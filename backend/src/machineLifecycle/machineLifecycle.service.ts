import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../auth/types/authenticatedUser';
import { findUserPermissionCodes } from '../auth/userAccess.repository';
import { recordBillingAudit } from '../billing/billingAudit/billingAudit';
import {
  firstDayOfMonth,
  toBillingDay,
} from '../billing/billingCalendar/billingDay';
import { DatabaseService } from '../database/database.service';
import { ServiceDatabaseService } from '../database/serviceDatabase.service';
import { toPersonName } from '../machineHistory/machineHistoryMapper';
import { EnterpriseThresholdService } from './enterpriseThreshold.service';
import { OrganisationBillingAccountService } from './organisationBillingAccount.service';
import {
  canRequestTransfer,
  LifecycleAction,
  listAvailableActions,
  MACHINE_LIFECYCLE_PERMISSION,
  planTransition,
  toLifecycleState,
} from './lifecycleTransitions';
import { applyMachineTransition } from './machineActivations.repository';
import { hasLiveFinalCharge } from './machineDeletion.repository';
import * as lifecycleRepository from './machineLifecycle.repository';
import { findVisibleLifecycleMachine } from './visibleMachine';
import {
  BulkLifecycleResult,
  LifecycleChangeResult,
  MachineLifecycle,
} from './types/machineLifecycleResponse';

const MACHINE_NOT_FOUND_MESSAGE = 'Machine not found.';
const NO_BILLING_ACCOUNT_MESSAGE =
  'Set up billing for this organisation before changing machine lifecycle.';
const SUSPENDED_MESSAGE =
  'This account is suspended: new activations are paused until it is paid.';
const SELL_BY_TRANSFER_MESSAGE =
  'A machine is sold by transferring it to the receiving organisation.';
const STATE_CHANGED_MESSAGE =
  'This machine changed while you were working on it. Refresh and try again.';

const FINAL_CHARGE_MESSAGE =
  "This machine has a final charge for this month, so it can't be activated until next month.";

const BECOMES_ACTIVE: LifecycleAction[] = ['activate', 'reactivate'];
const FALLBACK_TIMEZONE = 'Australia/Brisbane';

@Injectable()
export class MachineLifecycleService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly serviceDatabase: ServiceDatabaseService,
    private readonly enterpriseThresholdService: EnterpriseThresholdService,
    private readonly organisationBillingAccountService: OrganisationBillingAccountService,
  ) {}

  getLifecycle = (
    actor: AuthenticatedUser,
    machineId: string,
  ): Promise<MachineLifecycle> =>
    this.databaseService.withActor(actor, async (client) => {
      const machine = await findVisibleLifecycleMachine(
        client,
        actor,
        machineId,
      );
      if (!machine) throw new NotFoundException(MACHINE_NOT_FOUND_MESSAGE);
      const [events, permissions] = await Promise.all([
        lifecycleRepository.listLifecycleEvents(client, machineId),
        findUserPermissionCodes(client, actor.userId),
      ]);
      const state = toLifecycleState(machine.lifecycle_state);
      const canManage = permissions.includes(MACHINE_LIFECYCLE_PERMISSION);
      return {
        machineId,
        lifecycleState: state,
        availableActions: listAvailableActions(state, canManage),
        canRequestTransfer: canRequestTransfer(state, canManage),
        activeUntil: machine.active_until ?? null,
        events: events.map((event) => ({
          id: event.id,
          fromState: event.from_state,
          toState: event.to_state,
          reason: event.reason,
          occurredAt: event.occurred_at.toISOString(),
          actorName:
            event.actor_first_name || event.actor_last_name
              ? toPersonName(event.actor_first_name, event.actor_last_name)
              : null,
          transferId: event.transfer_id,
        })),
      };
    });

  // 'sell' is refused here: it only happens through an approved transfer.
  applyAction = async (
    actor: AuthenticatedUser,
    machineId: string,
    action: LifecycleAction,
    reason: string | null,
    now = new Date(),
  ): Promise<LifecycleChangeResult> => {
    if (BECOMES_ACTIVE.includes(action))
      await this.organisationBillingAccountService.ensureForActivation(actor);
    const machine = await this.databaseService.withActor(actor, (client) =>
      findVisibleLifecycleMachine(client, actor, machineId),
    );
    if (!machine) throw new NotFoundException(MACHINE_NOT_FOUND_MESSAGE);
    // A received machine can be deactivated or archived before its new
    // organisation has ever set up billing.
    const needsBillingAccount =
      BECOMES_ACTIVE.includes(action) || !machine.active_until;
    if (
      needsBillingAccount &&
      (!machine.billing_account_id || !machine.timezone)
    )
      throw new ConflictException(NO_BILLING_ACCOUNT_MESSAGE);
    if (machine.suspended_at && BECOMES_ACTIVE.includes(action))
      throw new ForbiddenException(SUSPENDED_MESSAGE);

    if (action === 'sell')
      throw new ConflictException(SELL_BY_TRANSFER_MESSAGE);

    const current = toLifecycleState(machine.lifecycle_state);
    const today = toBillingDay(now, machine.timezone ?? FALLBACK_TIMEZONE);
    // It has paid for this month by the day and left the peak: counting it
    // again would bill the same month twice.
    if (
      BECOMES_ACTIVE.includes(action) &&
      (await hasLiveFinalCharge(
        this.serviceDatabase,
        machineId,
        firstDayOfMonth(today),
      ))
    )
      throw new ConflictException(FINAL_CHARGE_MESSAGE);
    const plan = planTransition(action, current, today);
    if (!plan)
      throw new ConflictException(`A ${current} machine can't be ${action}d.`);
    const billingAccountId = machine.billing_account_id;

    return this.serviceDatabase.transaction(async (client) => {
      const eventId = await applyMachineTransition(client, {
        machineId,
        tenantId: actor.tenantId,
        billingAccountId,
        fromState: plan.from,
        toState: plan.to,
        activatedOn: plan.activatedOn,
        billingEnd: plan.billingEnd,
        actorUserId: actor.userId,
        reason,
        transferId: null,
      });
      if (!eventId) throw new ConflictException(STATE_CHANGED_MESSAGE);
      await recordBillingAudit(client, actor, {
        action: 'update',
        entityType: 'machine_lifecycle',
        entityId: machineId,
        billingAccountId,
        from: plan.from,
        to: plan.to,
        reason,
        metadata: {
          lifecycleAction: action,
          countedFrom: plan.activatedOn,
          billedUntilExclusive: plan.billingEnd,
        },
      });
      const enterpriseReviewRaised =
        plan.to === 'active' &&
        (await this.enterpriseThresholdService.raiseTaskIfReached(
          client,
          actor,
          billingAccountId,
          today,
        ));
      return {
        machineId,
        action,
        fromState: plan.from,
        lifecycleState: plan.to,
        countedFrom: plan.activatedOn,
        billedUntilExclusive: plan.billingEnd,
        enterpriseReviewRaised,
      };
    });
  };

  // Each machine is its own transaction, so one machine in the wrong state
  // doesn't undo the rest; failures come back with their reason.
  applyBulkAction = async (
    actor: AuthenticatedUser,
    machineIds: string[],
    action: LifecycleAction,
    reason: string | null,
  ): Promise<BulkLifecycleResult> => {
    const result: BulkLifecycleResult = { applied: [], failed: [] };
    for (const machineId of machineIds) {
      try {
        result.applied.push(
          await this.applyAction(actor, machineId, action, reason),
        );
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        result.failed.push({ machineId, message: error.message });
      }
    }
    return result;
  };
}

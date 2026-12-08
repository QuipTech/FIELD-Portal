import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../auth/types/authenticatedUser';
import { recordBillingAudit } from '../billing/billingAudit/billingAudit';
import { toBillingDay } from '../billing/billingCalendar/billingDay';
import { BillingConfigService } from '../billing/billingConfig/billingConfig.service';
import { DatabaseService } from '../database/database.service';
import { ServiceDatabaseService } from '../database/serviceDatabase.service';
import { OrganisationBillingAccountService } from './organisationBillingAccount.service';
import { findVisibleLifecycleMachine } from './visibleMachine';

const MACHINE_NOT_FOUND_MESSAGE = 'Machine not found.';
const NOT_CARRIED_MESSAGE = 'This machine is not waiting to be kept active.';
const SUSPENDED_MESSAGE =
  'This account is suspended: new activations are paused until it is paid.';

// A machine received by transfer runs until the end of the month the
// previous owner pays for (migration 0145). Keeping it starts this
// organisation's billing on that day; otherwise it leaves active then.
@Injectable()
export class MachineCarryOverService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly serviceDatabase: ServiceDatabaseService,
    private readonly billingConfig: BillingConfigService,
    private readonly organisationBillingAccountService: OrganisationBillingAccountService,
  ) {}

  keepActive = async (
    actor: AuthenticatedUser,
    machineId: string,
  ): Promise<{ machineId: string; billedFrom: string }> => {
    const find = () =>
      this.databaseService.withActor(actor, (client) =>
        findVisibleLifecycleMachine(client, actor, machineId),
      );
    const before = await find();
    if (!before) throw new NotFoundException(MACHINE_NOT_FOUND_MESSAGE);
    if (!before.active_until) throw new ConflictException(NOT_CARRIED_MESSAGE);
    await this.organisationBillingAccountService.ensureForActivation(actor);
    const machine = await find();
    if (!machine?.billing_account_id)
      throw new ConflictException(NOT_CARRIED_MESSAGE);
    if (machine.suspended_at) throw new ForbiddenException(SUSPENDED_MESSAGE);
    const billingAccountId = machine.billing_account_id;

    return this.serviceDatabase.transaction(async (client) => {
      const result = await client.query<{ billed_from: string | null }>(
        `SELECT billing.keep_machine_active($1, $2, $3, $4)::text AS billed_from`,
        [machineId, actor.tenantId, billingAccountId, actor.userId],
      );
      const billedFrom = result.rows[0]?.billed_from;
      if (!billedFrom) throw new ConflictException(NOT_CARRIED_MESSAGE);
      await recordBillingAudit(client, actor, {
        action: 'update',
        entityType: 'machine_lifecycle',
        entityId: machineId,
        billingAccountId,
        from: 'active',
        to: 'active',
        reason: 'Kept active after transfer',
        metadata: { countedFrom: billedFrom },
      });
      return { machineId, billedFrom };
    });
  };

  // Safe to repeat: only machines whose cover has ended change.
  endExpiredCover = async (now = new Date()): Promise<number> => {
    const { DEFAULT_BILLING_TIMEZONE } = await this.billingConfig.loadConfig();
    const result = await this.serviceDatabase.query<{ ended: number }>(
      `SELECT billing.end_carried_over_machines($1) AS ended`,
      [toBillingDay(now, DEFAULT_BILLING_TIMEZONE)],
    );
    return result.rows[0]?.ended ?? 0;
  };
}

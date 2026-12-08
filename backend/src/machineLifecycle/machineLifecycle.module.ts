import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { MachineCarryOverService } from './machineCarryOver.service';
import { MachineCarryOverWorker } from './machineCarryOver.worker';
import { EnterpriseThresholdService } from './enterpriseThreshold.service';
import { MachineLifecycleController } from './machineLifecycle.controller';
import { MachineDeletionService } from './machineDeletion.service';
import { MachineLifecycleService } from './machineLifecycle.service';
import { OrganisationBillingAccountService } from './organisationBillingAccount.service';
import { ActivationQuoteService } from './activationQuote.service';
import { MachineTransfersController } from './transfers/machineTransfers.controller';
import { MachineTransferApprovalService } from './transfers/machineTransferApproval.service';
import { MachineTransfersService } from './transfers/machineTransfers.service';

// Machine lifecycle and activation (billing spec section 4): what decides
// whether a machine is billed, and transfers between organisations.
@Module({
  imports: [BillingModule],
  controllers: [MachineLifecycleController, MachineTransfersController],
  providers: [
    MachineLifecycleService,
    MachineDeletionService,
    MachineCarryOverService,
    MachineCarryOverWorker,
    MachineTransfersService,
    MachineTransferApprovalService,
    EnterpriseThresholdService,
    OrganisationBillingAccountService,
    ActivationQuoteService,
  ],
})
export class MachineLifecycleModule {}

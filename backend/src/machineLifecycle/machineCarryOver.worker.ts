import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MachineCarryOverService } from './machineCarryOver.service';

// Hourly. It raises no charge, so it runs even where the billing run is off.
// (Cron handlers are methods: @Cron only decorates methods.)
@Injectable()
export class MachineCarryOverWorker {
  private readonly logger = new Logger(MachineCarryOverWorker.name);

  constructor(private readonly carryOver: MachineCarryOverService) {}

  @Cron(CronExpression.EVERY_HOUR)
  async endExpiredCover(): Promise<void> {
    try {
      const ended = await this.carryOver.endExpiredCover();
      if (ended)
        this.logger.log(`Deactivated ${ended} transferred machine(s).`);
    } catch (error) {
      this.logger.error(`Ending transfer cover failed: ${String(error)}`);
    }
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseService } from '../../database/database.service';
import { logMissedSlots } from './gnss.repository';

// A scheduled reading must reach the server within this long of its slot.
export const LTE_GRACE_MINUTES = 30;
// How far back a slot is still checked (covers a restart or a missed run).
export const LTE_LOOKBACK_HOURS = 24;

// Every 5 minutes: logs an lte_error for each machine whose scheduled GNSS
// reading didn't arrive in time (gnss_log_missed_slots, 0149). The database
// function takes a lock, so one container runs it at a time, and a unique
// index keeps it to one error per machine per slot. Disable with
// GNSS_LTE_CHECK_ENABLED=false.
@Injectable()
export class GnssLteCheckWorker {
  private readonly logger = new Logger(GnssLteCheckWorker.name);
  private readonly isEnabled: boolean;
  private isRunning = false;

  constructor(
    private readonly databaseService: DatabaseService,
    configService: ConfigService,
  ) {
    this.isEnabled =
      configService.get<string>('GNSS_LTE_CHECK_ENABLED') !== 'false';
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async checkMissedSlots(): Promise<number> {
    if (!this.isEnabled || this.isRunning) return 0;
    this.isRunning = true;
    try {
      const logged = await this.databaseService.transaction((client) =>
        logMissedSlots(client, LTE_GRACE_MINUTES, LTE_LOOKBACK_HOURS),
      );
      if (logged) this.logger.log(`Logged ${logged} GNSS lte_error(s).`);
      return logged;
    } catch (error) {
      this.logger.error(`GNSS missed-slot check failed: ${String(error)}`);
      return 0;
    } finally {
      this.isRunning = false;
    }
  }
}

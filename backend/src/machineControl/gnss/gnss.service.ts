import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuthenticatedUser } from '../../auth/types/authenticatedUser';
import { DatabaseService } from '../../database/database.service';
import { PairedDevice } from '../session/deviceSession.service';
import {
  CreateGnssReadingDto,
  DutyStatus,
  GnssDateRangeQueryDto,
  GnssEventsQueryDto,
  GnssPageQueryDto,
  UpdateMachineGnssDto,
} from './gnss.dtos';
import * as repository from './gnss.repository';
import { DateRange, GnssEventRow, GnssReadingRow } from './gnss.repository';

export const gnssErrors = {
  machineNotFound: () =>
    new NotFoundException({
      code: 'machine_not_found',
      message: "That machine isn't in your organisation.",
    }),
  readingIdTaken: () =>
    new ConflictException({
      code: 'gnss_reading_id_taken',
      message: 'This clientReadingId belongs to another machine.',
    }),
  invalidReading: (message: string) =>
    new BadRequestException({ code: 'gnss_reading_invalid', message }),
  invalidRange: () =>
    new BadRequestException({
      code: 'gnss_range_invalid',
      message: '`from` must be before `to`.',
    }),
};

export const toReading = (row: GnssReadingRow) => ({
  id: row.id,
  clientReadingId: row.client_reading_id,
  machineId: row.machine_id,
  sessionId: row.session_id,
  takenAt: row.taken_at,
  receivedAt: row.received_at,
  lat: row.lat,
  lng: row.lng,
  heightM: row.height_m,
  fixQuality: row.fix_quality,
  rtkFixed: row.rtk_fixed,
  satellites: row.satellites,
  hdop: row.hdop,
  source: row.source,
  scheduledSlot: row.scheduled_slot,
});

export const toEvent = (row: GnssEventRow) => ({
  id: row.id,
  machineId: row.machine_id,
  type: row.type,
  occurredAt: row.occurred_at,
  lat: row.lat,
  lng: row.lng,
  readingId: row.reading_id,
  scheduledSlot: row.scheduled_slot,
  slotAt: row.slot_at,
  details: row.details,
});

const toRange = (query: GnssDateRangeQueryDto): DateRange => {
  const range = {
    from: query.from ? new Date(query.from) : null,
    to: query.to ? new Date(query.to) : null,
  };
  if (range.from && range.to && range.from >= range.to) {
    throw gnssErrors.invalidRange();
  }
  return range;
};

const toPage = (query: GnssPageQueryDto) => ({
  limit: query.pageSize,
  offset: (query.page - 1) * query.pageSize,
});

@Injectable()
export class GnssService {
  constructor(private readonly db: DatabaseService) {}

  // ── Tablet ──────────────────────────────────────────────────────────

  // Idempotent on clientReadingId: a retry gets the stored reading back.
  recordReading = async (device: PairedDevice, dto: CreateGnssReadingDto) => {
    const reading = this.normalise(device, dto);
    return this.db.withTenant(device.tenantId, async (client) => {
      if (dto.timezone) {
        await repository.setMachineTimezone(
          client,
          device.machineId,
          dto.timezone,
        );
      }
      const inserted = await repository.insertReading(client, reading);
      if (inserted) return { ...toReading(inserted), duplicate: false };
      const existing = await repository.findReadingByClientId(
        client,
        reading.clientReadingId,
      );
      // Another organisation's reading is hidden by RLS: also a conflict.
      if (!existing || existing.machine_id !== device.machineId) {
        throw gnssErrors.readingIdTaken();
      }
      return { ...toReading(existing), duplicate: true };
    });
  };

  // What the tablet needs to take scheduled readings.
  deviceSchedule = (device: PairedDevice) =>
    this.db.withTenant(device.tenantId, async (client) => {
      const machine = await repository.findOwnMachine(client, device.machineId);
      return {
        scheduleTimes: await repository.findScheduleTimes(
          client,
          device.tenantId,
        ),
        timezone: machine?.timezone ?? null,
        dutyStatus: machine?.duty_status ?? 'on_duty',
      };
    });

  setDeviceTimezone = (device: PairedDevice, timezone: string) =>
    this.db.withTenant(device.tenantId, async (client) => {
      await repository.setMachineTimezone(client, device.machineId, timezone);
    });

  setDeviceDutyStatus = (device: PairedDevice, dutyStatus: DutyStatus) =>
    this.db.withTenant(device.tenantId, async (client) => {
      await repository.setMachineDutyStatus(
        client,
        device.machineId,
        dutyStatus,
      );
    });

  // ── Portal ──────────────────────────────────────────────────────────

  getSchedule = (actor: AuthenticatedUser) =>
    this.db.withActor(actor, async (client) => ({
      scheduleTimes: await repository.findScheduleTimes(client, actor.tenantId),
    }));

  updateSchedule = (actor: AuthenticatedUser, scheduleTimes: string[]) =>
    this.db.withActor(actor, async (client) => ({
      scheduleTimes: await repository.updateScheduleTimes(
        client,
        actor.tenantId,
        [...scheduleTimes].sort(),
      ),
    }));

  latestLocations = (actor: AuthenticatedUser) =>
    this.db.withActor(actor, async (client) => ({
      machines: (await repository.listLatestLocations(client)).map((row) => ({
        machineId: row.machine_id,
        machineLabel: row.machine_label,
        timezone: row.timezone,
        dutyStatus: row.duty_status,
        reading: toReading(row),
      })),
    }));

  machineSettings = (actor: AuthenticatedUser, machineId: string) =>
    this.db.withActor(actor, async (client) => {
      const machine = await this.requireMachine(client, machineId);
      return { timezone: machine.timezone, dutyStatus: machine.duty_status };
    });

  updateMachineSettings = (
    actor: AuthenticatedUser,
    machineId: string,
    dto: UpdateMachineGnssDto,
  ) =>
    this.db.withActor(actor, async (client) => {
      await this.requireMachine(client, machineId);
      if (dto.timezone) {
        await repository.setMachineTimezone(client, machineId, dto.timezone);
      }
      if (dto.dutyStatus) {
        await repository.setMachineDutyStatus(
          client,
          machineId,
          dto.dutyStatus,
        );
      }
      const machine = await this.requireMachine(client, machineId);
      return { timezone: machine.timezone, dutyStatus: machine.duty_status };
    });

  listReadings = async (
    actor: AuthenticatedUser,
    machineId: string,
    query: GnssPageQueryDto,
  ) => {
    const range = toRange(query);
    return this.db.withActor(actor, async (client) => {
      await this.requireMachine(client, machineId);
      const { rows, total } = await repository.listReadings(
        client,
        machineId,
        range,
        toPage(query),
      );
      return {
        items: rows.map(toReading),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  };

  listEvents = async (
    actor: AuthenticatedUser,
    machineId: string,
    query: GnssEventsQueryDto,
  ) => {
    const range = toRange(query);
    return this.db.withActor(actor, async (client) => {
      await this.requireMachine(client, machineId);
      const { rows, total } = await repository.listEvents(
        client,
        machineId,
        range,
        query.type ?? null,
        toPage(query),
      );
      return {
        items: rows.map(toEvent),
        page: query.page,
        pageSize: query.pageSize,
        total,
      };
    });
  };

  errorReport = async (
    actor: AuthenticatedUser,
    query: GnssDateRangeQueryDto,
  ) => {
    const range = toRange(query);
    return this.db.withActor(actor, async (client) => {
      const machines = (await repository.errorReport(client, range)).map(
        (row) => ({
          machineId: row.machine_id,
          machineLabel: row.machine_label,
          rtkErrors: Number(row.rtk_errors),
          lteErrors: Number(row.lte_errors),
          lastErrorAt: row.last_error_at,
        }),
      );
      return {
        from: range.from,
        to: range.to,
        totals: {
          rtkErrors: machines.reduce((sum, m) => sum + m.rtkErrors, 0),
          lteErrors: machines.reduce((sum, m) => sum + m.lteErrors, 0),
        },
        machines,
      };
    });
  };

  private requireMachine = async (client: PoolClient, machineId: string) => {
    const machine = await repository.findOwnMachine(client, machineId);
    if (!machine) throw gnssErrors.machineNotFound();
    return machine;
  };

  private normalise = (device: PairedDevice, dto: CreateGnssReadingDto) => {
    const lat = dto.lat ?? null;
    const lng = dto.lng ?? null;
    if ((lat === null) !== (lng === null)) {
      throw gnssErrors.invalidReading('Send lat and lng together.');
    }
    if (dto.source === 'session' && dto.scheduledSlot) {
      throw gnssErrors.invalidReading(
        'scheduledSlot is only for source "schedule".',
      );
    }
    // Fix quality 0 has no position, whatever the receiver put in the fields.
    const noFix = dto.fixQuality === 0;
    const hasPosition = !noFix && lat !== null;
    return {
      clientReadingId: dto.clientReadingId,
      tenantId: device.tenantId,
      machineId: device.machineId,
      sessionId: device.deviceId,
      takenAt: new Date(dto.takenAt),
      lat: hasPosition ? lat : null,
      lng: hasPosition ? lng : null,
      heightM: hasPosition ? (dto.heightM ?? null) : null,
      fixQuality: dto.fixQuality,
      satellites: dto.satellites ?? null,
      hdop: dto.hdop ?? null,
      source: dto.source,
      scheduledSlot: dto.source === 'schedule' ? dto.scheduledSlot! : null,
    };
  };
}

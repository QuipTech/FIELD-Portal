import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  registerDecorator,
} from 'class-validator';

export const GNSS_SOURCES = ['session', 'schedule'] as const;
export type GnssSource = (typeof GNSS_SOURCES)[number];
export const GNSS_EVENT_TYPES = ['rtk_error', 'lte_error'] as const;
export type GnssEventType = (typeof GNSS_EVENT_TYPES)[number];
export const DUTY_STATUSES = ['on_duty', 'off_duty', 'offline'] as const;
export type DutyStatus = (typeof DUTY_STATUSES)[number];

export const DEFAULT_GNSS_SCHEDULE = ['07:00', '15:00'];
export const MAX_SCHEDULE_TIMES = 24;
// 'HH:MM' on the 24-hour clock, the same rule as gnss_is_slot() (0149).
export const SLOT_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const SLOT_MESSAGE = 'Schedule times are HH:MM on the 24-hour clock.';

export const isIanaTimeZone = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value.includes('/')) {
    return value === 'UTC';
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

// An IANA time zone name such as "Australia/Perth" (or "UTC").
const IsIanaTimeZone =
  () =>
  (target: object, propertyName: string): void =>
    registerDecorator({
      name: 'isIanaTimeZone',
      target: target.constructor,
      propertyName,
      options: { message: 'timezone must be an IANA time zone name.' },
      validator: { validate: isIanaTimeZone },
    });

// One GNSS reading from the tablet. The machine, organisation and session
// come from the device token, never from here.
export class CreateGnssReadingDto {
  @IsUUID()
  clientReadingId!: string;

  // The receiver's UTC time. An offset other than Z is accepted and converted.
  @IsISO8601({ strict: true })
  takenAt!: string;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-90)
  @Max(90)
  lat?: number | null;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-180)
  @Max(180)
  lng?: number | null;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(-1000)
  @Max(20000)
  heightM?: number | null;

  // NMEA GGA fix quality: 0 no fix … 4 RTK fixed, 5 RTK float …
  @IsInt()
  @Min(0)
  @Max(9)
  fixQuality!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(255)
  satellites?: number | null;

  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  hdop?: number | null;

  @IsIn(GNSS_SOURCES)
  source!: GnssSource;

  // Set only when source is 'schedule': the slot this reading answers.
  @ValidateIf((dto: CreateGnssReadingDto) => dto.source === 'schedule')
  @Matches(SLOT_PATTERN, { message: SLOT_MESSAGE })
  scheduledSlot?: string;

  // The machine's IANA time zone, when the tablet knows it.
  @IsOptional()
  @IsIanaTimeZone()
  timezone?: string;
}

export class SetGnssTimezoneDto {
  @IsIanaTimeZone()
  timezone!: string;
}

export class SetDutyStatusDto {
  @IsIn(DUTY_STATUSES)
  dutyStatus!: DutyStatus;
}

// A Portal person's settings for one machine.
export class UpdateMachineGnssDto {
  @IsOptional()
  @IsIanaTimeZone()
  timezone?: string;

  @IsOptional()
  @IsIn(DUTY_STATUSES)
  dutyStatus?: DutyStatus;
}

export class UpdateGnssScheduleDto {
  @IsArray()
  @ArrayMaxSize(MAX_SCHEDULE_TIMES)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(5, { each: true })
  @Matches(SLOT_PATTERN, { each: true, message: SLOT_MESSAGE })
  scheduleTimes!: string[];
}

// `from` is inclusive and `to` exclusive; both ISO timestamps.
export class GnssDateRangeQueryDto {
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

export class GnssPageQueryDto extends GnssDateRangeQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  pageSize: number = 100;
}

export class GnssEventsQueryDto extends GnssPageQueryDto {
  @IsOptional()
  @IsIn(GNSS_EVENT_TYPES)
  type?: GnssEventType;
}

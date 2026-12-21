import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../auth/decorators/currentUser.decorator';
import { RequirePermissions } from '../../auth/decorators/requirePermissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwtAuthGuard';
import { RequirePermissionsGuard } from '../../auth/guards/requirePermissions.guard';
import { AuthenticatedUser } from '../../auth/types/authenticatedUser';
import { MC_PERMISSIONS } from '../access/machineControlAccess';
import { RequireMachineControlGuard } from '../access/requireMachineControl.guard';
import { PairedDevice } from '../session/deviceSession.service';
import { CurrentDevice, DeviceTokenGuard } from '../session/deviceToken.guard';
import {
  CreateGnssReadingDto,
  GnssDateRangeQueryDto,
  GnssEventsQueryDto,
  GnssPageQueryDto,
  SetDutyStatusDto,
  SetGnssTimezoneDto,
  UpdateGnssScheduleDto,
  UpdateMachineGnssDto,
} from './gnss.dtos';
import { GnssService } from './gnss.service';

// The machine's tablet, signed in with its device token. The token decides
// the machine, organisation and session; the body never does.
@Controller('mc/device/gnss')
@UseGuards(DeviceTokenGuard)
export class DeviceGnssController {
  constructor(private readonly gnss: GnssService) {}

  // A retry with the same clientReadingId returns the stored reading
  // (duplicate: true) and writes nothing.
  @Post('readings')
  recordReading(
    @CurrentDevice() device: PairedDevice,
    @Body() dto: CreateGnssReadingDto,
  ) {
    return this.gnss.recordReading(device, dto);
  }

  // The organisation's schedule times (machine local time), the machine's
  // time zone and duty status.
  @Get('schedule')
  @Header('Cache-Control', 'no-store')
  schedule(@CurrentDevice() device: PairedDevice) {
    return this.gnss.deviceSchedule(device);
  }

  @Put('timezone')
  @HttpCode(HttpStatus.NO_CONTENT)
  setTimezone(
    @CurrentDevice() device: PairedDevice,
    @Body() dto: SetGnssTimezoneDto,
  ) {
    return this.gnss.setDeviceTimezone(device, dto.timezone);
  }

  // Off duty or offline: the missed-slot check leaves the machine alone.
  @Put('duty')
  @HttpCode(HttpStatus.NO_CONTENT)
  setDuty(
    @CurrentDevice() device: PairedDevice,
    @Body() dto: SetDutyStatusDto,
  ) {
    return this.gnss.setDeviceDutyStatus(device, dto.dutyStatus);
  }
}

// The Portal's view of its own organisation's GNSS data.
@Controller('gnss')
@UseGuards(JwtAuthGuard, RequirePermissionsGuard, RequireMachineControlGuard)
export class GnssController {
  constructor(private readonly gnss: GnssService) {}

  @Get('schedule')
  @RequirePermissions(MC_PERMISSIONS.view)
  getSchedule(@CurrentUser() actor: AuthenticatedUser) {
    return this.gnss.getSchedule(actor);
  }

  @Put('schedule')
  @RequirePermissions(MC_PERMISSIONS.manageDevices)
  updateSchedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateGnssScheduleDto,
  ) {
    return this.gnss.updateSchedule(actor, dto.scheduleTimes);
  }

  @Get('locations/latest')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions(MC_PERMISSIONS.view)
  latestLocations(@CurrentUser() actor: AuthenticatedUser) {
    return this.gnss.latestLocations(actor);
  }

  @Get('error-report')
  @RequirePermissions(MC_PERMISSIONS.view)
  errorReport(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: GnssDateRangeQueryDto,
  ) {
    return this.gnss.errorReport(actor, query);
  }
}

@Controller('machines/:machineId/gnss')
@UseGuards(JwtAuthGuard, RequirePermissionsGuard, RequireMachineControlGuard)
export class MachineGnssController {
  constructor(private readonly gnss: GnssService) {}

  @Get('settings')
  @RequirePermissions(MC_PERMISSIONS.view)
  settings(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('machineId', ParseUUIDPipe) machineId: string,
  ) {
    return this.gnss.machineSettings(actor, machineId);
  }

  @Patch('settings')
  @RequirePermissions(MC_PERMISSIONS.manageDevices)
  updateSettings(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('machineId', ParseUUIDPipe) machineId: string,
    @Body() dto: UpdateMachineGnssDto,
  ) {
    return this.gnss.updateMachineSettings(actor, machineId, dto);
  }

  @Get('readings')
  @RequirePermissions(MC_PERMISSIONS.view)
  readings(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('machineId', ParseUUIDPipe) machineId: string,
    @Query() query: GnssPageQueryDto,
  ) {
    return this.gnss.listReadings(actor, machineId, query);
  }

  @Get('events')
  @RequirePermissions(MC_PERMISSIONS.view)
  events(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('machineId', ParseUUIDPipe) machineId: string,
    @Query() query: GnssEventsQueryDto,
  ) {
    return this.gnss.listEvents(actor, machineId, query);
  }
}

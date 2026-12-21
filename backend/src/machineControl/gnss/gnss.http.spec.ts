import {
  ExecutionContext,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AddressInfo } from 'net';
import { JwtAuthGuard } from '../../auth/guards/jwtAuthGuard';
import { RequirePermissionsGuard } from '../../auth/guards/requirePermissions.guard';
import { RequireMachineControlGuard } from '../access/requireMachineControl.guard';
import { DeviceTokenGuard } from '../session/deviceToken.guard';
import {
  DeviceGnssController,
  GnssController,
  MachineGnssController,
} from './gnss.controller';
import { GnssService } from './gnss.service';

const DEVICE = {
  deviceId: 'device-1',
  machineId: 'machine-from-token',
  tenantId: 'org-from-token',
  machineLabel: 'PLANT-1',
};
const MACHINE_ID = '3f0c9a52-8f4e-4d57-9d0b-5a1c2e7b9f10';

// Request validation and identity for the GNSS routes; the service is a mock
// (test/machineGnss covers it against the database).
describe('GNSS HTTP', () => {
  let app: INestApplication;
  let base: string;
  const service = {
    recordReading: jest.fn().mockResolvedValue({ id: 'r1' }),
    deviceSchedule: jest.fn().mockResolvedValue({ scheduleTimes: [] }),
    setDeviceTimezone: jest.fn().mockResolvedValue(undefined),
    setDeviceDutyStatus: jest.fn().mockResolvedValue(undefined),
    updateSchedule: jest.fn().mockResolvedValue({ scheduleTimes: [] }),
    listReadings: jest.fn().mockResolvedValue({ items: [] }),
    listEvents: jest.fn().mockResolvedValue({ items: [] }),
    errorReport: jest.fn().mockResolvedValue({ machines: [] }),
  };
  const allow = { canActivate: () => true };
  const deviceGuard = {
    canActivate: (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      if (request.headers.authorization !== 'Bearer good') return false;
      request.mcDevice = DEVICE;
      return true;
    },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        DeviceGnssController,
        GnssController,
        MachineGnssController,
      ],
      providers: [{ provide: GnssService, useValue: service }],
    })
      .overrideGuard(DeviceTokenGuard)
      .useValue(deviceGuard)
      .overrideGuard(JwtAuthGuard)
      .useValue(allow)
      .overrideGuard(RequirePermissionsGuard)
      .useValue(allow)
      .overrideGuard(RequireMachineControlGuard)
      .useValue(allow)
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(() => app.close());
  beforeEach(() => jest.clearAllMocks());

  const call = async (
    method: string,
    path: string,
    body?: unknown,
    token = 'good',
  ) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status,
      body: await response.json().catch(() => null),
    };
  };

  const reading = {
    clientReadingId: '6f1c0c1e-3b8f-4f7a-9d55-2a1f6c3b7e10',
    takenAt: '2026-12-18T07:00:05Z',
    lat: -31.95,
    lng: 115.86,
    heightM: 12.5,
    fixQuality: 4,
    satellites: 18,
    hdop: 0.7,
    source: 'schedule',
    scheduledSlot: '07:00',
    timezone: 'Australia/Perth',
  };

  describe('POST /mc/device/gnss/readings', () => {
    it('passes the device the token proved', async () => {
      expect(
        (await call('POST', '/mc/device/gnss/readings', reading)).status,
      ).toBe(201);
      expect(service.recordReading).toHaveBeenCalledWith(
        DEVICE,
        expect.objectContaining({ clientReadingId: reading.clientReadingId }),
      );
    });

    it('needs a device token', async () => {
      expect(
        (await call('POST', '/mc/device/gnss/readings', reading, 'bad')).status,
      ).toBe(403);
      expect(service.recordReading).not.toHaveBeenCalled();
    });

    it.each([
      'machineId',
      'orgId',
      'tenantId',
      'sessionId',
      'rtkFixed',
      'receivedAt',
    ])('refuses %s in the body', async (field) => {
      const { status } = await call('POST', '/mc/device/gnss/readings', {
        ...reading,
        [field]: 'x',
      });
      expect(status).toBe(400);
      expect(service.recordReading).not.toHaveBeenCalled();
    });

    it.each([
      ['a non-UUID clientReadingId', { clientReadingId: 'abc' }],
      ['a takenAt that is not a time', { takenAt: 'yesterday' }],
      ['latitude out of range', { lat: 91 }],
      ['fix quality out of range', { fixQuality: 10 }],
      ['an unknown source', { source: 'manual' }],
      ['a schedule reading without its slot', { scheduledSlot: undefined }],
      ['a malformed slot', { scheduledSlot: '7:00' }],
      ['an unknown time zone', { timezone: 'Mars/Olympus' }],
    ])('refuses %s', async (_label, change) => {
      const { status } = await call('POST', '/mc/device/gnss/readings', {
        ...reading,
        ...change,
      });
      expect(status).toBe(400);
    });

    it('accepts a reading with no fix and no position', async () => {
      const { status } = await call('POST', '/mc/device/gnss/readings', {
        clientReadingId: reading.clientReadingId,
        takenAt: reading.takenAt,
        fixQuality: 0,
        source: 'session',
      });
      expect(status).toBe(201);
    });
  });

  it('GET /mc/device/gnss/schedule answers for the token machine', async () => {
    expect((await call('GET', '/mc/device/gnss/schedule')).status).toBe(200);
    expect(service.deviceSchedule).toHaveBeenCalledWith(DEVICE);
  });

  it('PUT /mc/device/gnss/timezone and duty validate their values', async () => {
    expect(
      (
        await call('PUT', '/mc/device/gnss/timezone', {
          timezone: 'Europe/London',
        })
      ).status,
    ).toBe(204);
    expect(
      (await call('PUT', '/mc/device/gnss/timezone', { timezone: 'GMT+5' }))
        .status,
    ).toBe(400);
    expect(
      (await call('PUT', '/mc/device/gnss/duty', { dutyStatus: 'off_duty' }))
        .status,
    ).toBe(204);
    expect(
      (await call('PUT', '/mc/device/gnss/duty', { dutyStatus: 'asleep' }))
        .status,
    ).toBe(400);
  });

  it('PUT /gnss/schedule takes unique HH:MM times', async () => {
    expect(
      (
        await call('PUT', '/gnss/schedule', {
          scheduleTimes: ['07:00', '15:00'],
        })
      ).status,
    ).toBe(200);
    expect(
      (await call('PUT', '/gnss/schedule', { scheduleTimes: ['24:00'] }))
        .status,
    ).toBe(400);
    expect(
      (
        await call('PUT', '/gnss/schedule', {
          scheduleTimes: ['07:00', '07:00'],
        })
      ).status,
    ).toBe(400);
  });

  it('GET readings and events parse paging and the date filter', async () => {
    const readings = await call(
      'GET',
      `/machines/${MACHINE_ID}/gnss/readings?from=2026-12-01T00:00:00Z&page=2&pageSize=50`,
    );
    expect(readings.status).toBe(200);
    expect(service.listReadings).toHaveBeenCalledWith(
      undefined,
      MACHINE_ID,
      expect.objectContaining({
        from: '2026-12-01T00:00:00Z',
        page: 2,
        pageSize: 50,
      }),
    );
    expect(
      (await call('GET', `/machines/${MACHINE_ID}/gnss/readings?pageSize=501`))
        .status,
    ).toBe(400);
    expect(
      (await call('GET', `/machines/${MACHINE_ID}/gnss/events?type=gps_error`))
        .status,
    ).toBe(400);
    expect((await call('GET', '/machines/not-a-uuid/gnss/events')).status).toBe(
      400,
    );
    expect((await call('GET', '/gnss/error-report?to=soon')).status).toBe(400);
  });
});

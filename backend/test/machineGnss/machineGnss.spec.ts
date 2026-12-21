import { randomUUID } from 'crypto';
import { MachineAppPairingService } from '../../src/machineControl/pairing/machineAppPairing.service';
import {
  DeviceSessionService,
  PairedDevice,
} from '../../src/machineControl/session/deviceSession.service';
import { CreateGnssReadingDto } from '../../src/machineControl/gnss/gnss.dtos';
import { logMissedSlots } from '../../src/machineControl/gnss/gnss.repository';
import { GnssService } from '../../src/machineControl/gnss/gnss.service';
import {
  BillingTestDatabase,
  createBillingTestDatabase,
} from '../billing/billingTestDatabase';
import {
  actorsOf,
  seedSharingWorld,
  SharingWorld,
} from '../machineSharing/machineSharingFixtures';

// GNSS readings from a paired tablet, the rtk_error / lte_error events they
// produce, and the Portal's per-organisation views (migration 0149).
// Each test runs in one transaction, so now() is fixed for the whole test.
describe('machine GNSS', () => {
  let fixture: BillingTestDatabase;
  let world: SharingWorld;
  let actors: ReturnType<typeof actorsOf>;
  let pairing: MachineAppPairingService;
  let sessions: DeviceSessionService;
  let gnss: GnssService;

  beforeAll(async () => {
    fixture = await createBillingTestDatabase();
    pairing = new MachineAppPairingService(fixture.database);
    sessions = new DeviceSessionService(fixture.database);
    gnss = new GnssService(fixture.database);
  });
  afterAll(() => fixture.db.close());
  beforeEach(async () => {
    await fixture.db.exec('BEGIN');
    world = await seedSharingWorld(fixture);
    actors = actorsOf(fixture, world);
  });
  afterEach(() => fixture.db.exec('ROLLBACK'));

  // Pairs a tablet the way a real one does and returns what its token proves.
  const pairTablet = async (
    machineId = world.shared1.id,
    actor = actors.adminA,
  ): Promise<PairedDevice> => {
    const created = await pairing.createPairingCode(actor, machineId);
    await fixture.query("SELECT set_config('app.user_id', '', true)");
    const { deviceToken } = await pairing.pairDevice({
      code: created.code!,
      platform: 'android',
    });
    return (await sessions.authenticate(deviceToken))!;
  };

  const reading = (
    overrides: Partial<CreateGnssReadingDto> = {},
  ): CreateGnssReadingDto =>
    Object.assign(new CreateGnssReadingDto(), {
      clientReadingId: randomUUID(),
      takenAt: '2026-12-18T07:00:05Z',
      lat: -31.95,
      lng: 115.86,
      heightM: 12.5,
      fixQuality: 4,
      satellites: 18,
      hdop: 0.7,
      source: 'session',
      ...overrides,
    });

  const events = async (machineId = world.shared1.id) =>
    (
      await fixture.query(
        `SELECT type, occurred_at, lat, lng, reading_id, scheduled_slot, slot_at, details
         FROM machine_gnss_events WHERE machine_id = $1 ORDER BY created_at, occurred_at`,
        [machineId],
      )
    ).rows;

  const page = { page: 1, pageSize: 100 };

  describe('readings from the tablet', () => {
    it('takes the machine, organisation and session from the token', async () => {
      const device = await pairTablet();
      const saved = await gnss.recordReading(device, reading());
      expect(saved).toMatchObject({
        machineId: world.shared1.id,
        sessionId: device.deviceId,
        fixQuality: 4,
        rtkFixed: true,
        lat: -31.95,
        lng: 115.86,
        heightM: 12.5,
        source: 'session',
        scheduledSlot: null,
        duplicate: false,
      });
      expect(saved.takenAt).toEqual(new Date('2026-12-18T07:00:05Z'));
      const row = await fixture.query(
        'SELECT tenant_id, received_at = now() AS server_time FROM machine_gnss_readings WHERE id = $1',
        [saved.id],
      );
      expect(row.rows[0]).toEqual({
        tenant_id: fixture.ids.customerTenant,
        server_time: true,
      });
      expect(await events()).toEqual([]);
    });

    it('is idempotent on clientReadingId', async () => {
      const device = await pairTablet();
      const dto = reading({ fixQuality: 5 });
      const first = await gnss.recordReading(device, dto);
      const retry = await gnss.recordReading(device, {
        ...dto,
        lat: 1,
        lng: 1,
      });
      expect(retry).toEqual({ ...first, duplicate: true });
      const count = await fixture.query(
        'SELECT count(*)::int AS n FROM machine_gnss_readings WHERE client_reading_id = $1',
        [dto.clientReadingId],
      );
      expect(count.rows[0].n).toBe(1);
      expect(await events()).toHaveLength(1);
    });

    it("refuses another machine's clientReadingId, also across organisations", async () => {
      const deviceA = await pairTablet();
      const deviceB = await pairTablet(world.ownB.id, {
        tenantId: fixture.ids.setUpTenant,
        userId: fixture.ids.setUpAdmin,
        email: 'admin@old.test',
      });
      const dto = reading();
      await gnss.recordReading(deviceA, dto);
      await expect(gnss.recordReading(deviceB, dto)).rejects.toMatchObject({
        response: { code: 'gnss_reading_id_taken' },
      });
    });

    it('marks only fix quality 4 as RTK fixed and logs rtk_error otherwise', async () => {
      const device = await pairTablet();
      await gnss.recordReading(device, reading({ fixQuality: 4 }));
      const float = await gnss.recordReading(
        device,
        reading({
          fixQuality: 5,
          takenAt: '2026-12-18T08:00:00Z',
          source: 'schedule',
          scheduledSlot: '07:00',
        }),
      );
      expect(float.rtkFixed).toBe(false);
      expect(await events()).toEqual([
        {
          type: 'rtk_error',
          occurred_at: new Date('2026-12-18T08:00:00Z'),
          lat: -31.95,
          lng: 115.86,
          reading_id: float.id,
          scheduled_slot: '07:00',
          slot_at: null,
          details: expect.objectContaining({
            fixQuality: 5,
            satellites: 18,
            source: 'schedule',
            sessionId: device.deviceId,
          }),
        },
      ]);
    });

    it('stores no position for fix quality 0, and logs rtk_error without one', async () => {
      const device = await pairTablet();
      const saved = await gnss.recordReading(
        device,
        reading({ fixQuality: 0, lat: 0, lng: 0, heightM: 0 }),
      );
      expect(saved).toMatchObject({
        lat: null,
        lng: null,
        heightM: null,
        rtkFixed: false,
      });
      expect(await events()).toEqual([
        expect.objectContaining({ type: 'rtk_error', lat: null, lng: null }),
      ]);
    });

    it('rejects half a position and a slot on a session reading', async () => {
      const device = await pairTablet();
      await expect(
        gnss.recordReading(device, reading({ lng: null })),
      ).rejects.toMatchObject({ response: { code: 'gnss_reading_invalid' } });
      await expect(
        gnss.recordReading(device, reading({ scheduledSlot: '07:00' })),
      ).rejects.toMatchObject({ response: { code: 'gnss_reading_invalid' } });
    });

    it("saves the machine's time zone sent with a reading or on its own", async () => {
      const device = await pairTablet();
      await gnss.recordReading(
        device,
        reading({ timezone: 'Australia/Perth' }),
      );
      expect(await gnss.deviceSchedule(device)).toEqual({
        scheduleTimes: ['07:00', '15:00'],
        timezone: 'Australia/Perth',
        dutyStatus: 'on_duty',
      });
      await gnss.setDeviceTimezone(device, 'Australia/Brisbane');
      await gnss.setDeviceDutyStatus(device, 'off_duty');
      expect(
        await gnss.machineSettings(actors.adminA, world.shared1.id),
      ).toEqual({
        timezone: 'Australia/Brisbane',
        dutyStatus: 'off_duty',
      });
    });
  });

  describe('organisation schedule', () => {
    it('defaults to 07:00 and 15:00 and reaches the tablet once changed', async () => {
      const device = await pairTablet();
      expect(await gnss.getSchedule(actors.adminA)).toEqual({
        scheduleTimes: ['07:00', '15:00'],
      });
      expect(
        await gnss.updateSchedule(actors.adminA, ['18:30', '06:00']),
      ).toEqual({ scheduleTimes: ['06:00', '18:30'] });
      expect((await gnss.deviceSchedule(device)).scheduleTimes).toEqual([
        '06:00',
        '18:30',
      ]);
      // Another organisation keeps its own.
      expect(
        await gnss.getSchedule({
          tenantId: fixture.ids.setUpTenant,
          userId: fixture.ids.setUpAdmin,
          email: 'x',
        }),
      ).toEqual({ scheduleTimes: ['07:00', '15:00'] });
    });

    it('the database refuses a malformed schedule time', async () => {
      await expect(
        fixture.query(
          `UPDATE tenants SET gnss_schedule_times = ARRAY['7:00']::varchar[] WHERE id = $1`,
          [fixture.ids.customerTenant],
        ),
      ).rejects.toThrow(/gnss_schedule_times_check/);
    });
  });

  describe('Portal views', () => {
    const adminB = () => ({
      tenantId: fixture.ids.setUpTenant,
      userId: fixture.ids.setUpAdmin,
      email: 'admin@old.test',
    });

    it('lists the latest position per machine', async () => {
      const device1 = await pairTablet();
      const device2 = await pairTablet(world.shared2.id);
      await gnss.recordReading(
        device1,
        reading({ takenAt: '2026-12-18T01:00:00Z', lat: -31 }),
      );
      await gnss.recordReading(
        device1,
        reading({ takenAt: '2026-12-18T03:00:00Z', lat: -32 }),
      );
      // A newer reading with no fix doesn't hide the last known position.
      await gnss.recordReading(
        device1,
        reading({ takenAt: '2026-12-18T04:00:00Z', fixQuality: 0 }),
      );
      await gnss.recordReading(
        device2,
        reading({ takenAt: '2026-12-18T02:00:00Z', lat: -20 }),
      );

      const { machines } = await gnss.latestLocations(actors.adminA);
      expect(
        machines.map((m) => [m.machineLabel, m.reading.lat, m.reading.takenAt]),
      ).toEqual([
        ['PLANT-A1', -32, new Date('2026-12-18T03:00:00Z')],
        ['PLANT-A2', -20, new Date('2026-12-18T02:00:00Z')],
      ]);
      expect((await gnss.latestLocations(adminB())).machines).toEqual([]);
    });

    it('pages readings and events with a date filter', async () => {
      const device = await pairTablet();
      for (const hour of [1, 2, 3, 4, 5]) {
        await gnss.recordReading(
          device,
          reading({
            takenAt: `2026-12-18T0${hour}:00:00Z`,
            fixQuality: hour % 2 ? 4 : 2,
          }),
        );
      }
      const filtered = await gnss.listReadings(
        actors.adminA,
        world.shared1.id,
        {
          from: '2026-12-18T02:00:00Z',
          to: '2026-12-18T05:00:00Z',
          page: 2,
          pageSize: 2,
        },
      );
      expect(filtered.total).toBe(3);
      expect(filtered.items.map((r) => r.takenAt)).toEqual([
        new Date('2026-12-18T02:00:00Z'),
      ]);

      const rtk = await gnss.listEvents(actors.adminA, world.shared1.id, {
        ...page,
        type: 'rtk_error',
      });
      expect(rtk.items.map((e) => e.occurredAt)).toEqual([
        new Date('2026-12-18T04:00:00Z'),
        new Date('2026-12-18T02:00:00Z'),
      ]);
      expect(
        (
          await gnss.listEvents(actors.adminA, world.shared1.id, {
            ...page,
            type: 'lte_error',
          })
        ).total,
      ).toBe(0);
    });

    it('rejects a backwards range', async () => {
      await expect(
        gnss.listReadings(actors.adminA, world.shared1.id, {
          ...page,
          from: '2026-12-18T05:00:00Z',
          to: '2026-12-18T01:00:00Z',
        }),
      ).rejects.toMatchObject({ response: { code: 'gnss_range_invalid' } });
    });

    it("keeps one organisation out of another's machines and data", async () => {
      const device = await pairTablet();
      await gnss.recordReading(device, reading({ fixQuality: 1 }));
      await expect(
        gnss.listReadings(adminB(), world.shared1.id, page),
      ).rejects.toMatchObject({ response: { code: 'machine_not_found' } });
      await expect(
        gnss.updateMachineSettings(adminB(), world.shared1.id, {
          dutyStatus: 'offline',
        }),
      ).rejects.toMatchObject({ response: { code: 'machine_not_found' } });
      expect((await gnss.errorReport(adminB(), {})).machines).toEqual([]);

      // RLS itself: organisation B sees no rows and can't write A's machine.
      const seen = await fixture.asRole(
        'field_app',
        { tenantId: fixture.ids.setUpTenant },
        async (client) => ({
          readings: (await client.query('SELECT id FROM machine_gnss_readings'))
            .rows,
          events: (await client.query('SELECT id FROM machine_gnss_events'))
            .rows,
        }),
      );
      expect(seen).toEqual({ readings: [], events: [] });
      await expect(
        fixture.asRole(
          'field_app',
          { tenantId: fixture.ids.setUpTenant },
          (client) =>
            client.query(
              `INSERT INTO machine_gnss_readings
               (client_reading_id, tenant_id, machine_id, taken_at, fix_quality, source)
             VALUES ($1, $2, $3, now(), 4, 'session')`,
              [randomUUID(), fixture.ids.setUpTenant, world.shared1.id],
            ),
        ),
      ).rejects.toThrow(/row-level security/);
    });

    it('keeps readings and events append-only for the app', async () => {
      const device = await pairTablet();
      await gnss.recordReading(device, reading({ fixQuality: 1 }));
      for (const sql of [
        'UPDATE machine_gnss_readings SET lat = 0',
        'DELETE FROM machine_gnss_readings',
        'UPDATE machine_gnss_events SET lat = 0',
        'DELETE FROM machine_gnss_events',
      ]) {
        await expect(
          fixture.asRole(
            'field_app',
            { tenantId: fixture.ids.customerTenant },
            (client) => client.query(sql),
          ),
        ).rejects.toThrow(/permission denied/);
      }
    });

    it('reports errors per machine within the range', async () => {
      const device1 = await pairTablet();
      const device2 = await pairTablet(world.shared2.id);
      await gnss.recordReading(
        device1,
        reading({ fixQuality: 5, takenAt: '2026-12-10T01:00:00Z' }),
      );
      await gnss.recordReading(
        device1,
        reading({ fixQuality: 2, takenAt: '2026-12-11T01:00:00Z' }),
      );
      await gnss.recordReading(
        device2,
        reading({ fixQuality: 1, takenAt: '2026-12-11T02:00:00Z' }),
      );
      await gnss.recordReading(
        device2,
        reading({ fixQuality: 1, takenAt: '2026-11-01T02:00:00Z' }),
      );
      await fixture.query(
        `INSERT INTO machine_gnss_events (tenant_id, machine_id, type, occurred_at, scheduled_slot, slot_at)
         VALUES ($1, $2, 'lte_error', '2026-12-12T07:30:00Z', '07:00', '2026-12-12T07:00:00Z')`,
        [fixture.ids.customerTenant, world.shared2.id],
      );

      expect(
        await gnss.errorReport(actors.adminA, {
          from: '2026-12-01T00:00:00Z',
          to: '2026-12-31T00:00:00Z',
        }),
      ).toEqual({
        from: new Date('2026-12-01T00:00:00Z'),
        to: new Date('2026-12-31T00:00:00Z'),
        totals: { rtkErrors: 3, lteErrors: 1 },
        machines: [
          {
            machineId: world.shared1.id,
            machineLabel: 'PLANT-A1',
            rtkErrors: 2,
            lteErrors: 0,
            lastErrorAt: new Date('2026-12-11T01:00:00Z'),
          },
          {
            machineId: world.shared2.id,
            machineLabel: 'PLANT-A2',
            rtkErrors: 1,
            lteErrors: 1,
            lastErrorAt: new Date('2026-12-12T07:30:00Z'),
          },
        ],
      });
    });
  });

  describe('missed scheduled readings (lte_error)', () => {
    const TZ = 'Australia/Perth';

    // A slot 40 minutes ago in the machine's local time: past its 30-minute
    // grace period. The session started well before it.
    const setUpMissedSlot = async (machineId = world.shared1.id) => {
      const device = await pairTablet(machineId);
      const slot = (
        await fixture.query(
          `SELECT to_char((now() AT TIME ZONE $1) - interval '40 minutes', 'HH24:MI') AS slot,
             date_trunc('minute', now() - interval '40 minutes') AS slot_at`,
          [TZ],
        )
      ).rows[0] as { slot: string; slot_at: Date };
      await fixture.query(
        `UPDATE tenants SET gnss_schedule_times = ARRAY[$2]::varchar[] WHERE id = $1`,
        [fixture.ids.customerTenant, slot.slot],
      );
      await fixture.query(`UPDATE machines SET timezone = $2 WHERE id = $1`, [
        machineId,
        TZ,
      ]);
      await fixture.query(
        `UPDATE mc_devices SET paired_at = now() - interval '6 hours' WHERE id = $1`,
        [device.deviceId],
      );
      return { device, ...slot };
    };

    // The job runs as the app, like the worker.
    const runCheck = () =>
      fixture.asRole('field_app', {}, (client) =>
        logMissedSlots(client, 30, 24),
      );

    // A reading whose arrival time is set as the server would have stamped it.
    const receive = async (
      device: PairedDevice,
      dto: CreateGnssReadingDto,
      receivedAt: string,
    ) => {
      const saved = await gnss.recordReading(device, dto);
      await fixture.query(
        `UPDATE machine_gnss_readings SET received_at = now() + $2::interval WHERE id = $1`,
        [saved.id, receivedAt],
      );
      return saved;
    };

    it('logs one lte_error per missed slot, at the last known position', async () => {
      const { device, slot, slot_at } = await setUpMissedSlot();
      const last = await receive(
        device,
        reading({ takenAt: '2026-12-17T10:00:00Z', lat: -30.5, lng: 116.1 }),
        '-20 hours',
      );

      expect(await runCheck()).toBe(1);
      expect(await runCheck()).toBe(0);
      expect(await events()).toEqual([
        {
          type: 'lte_error',
          occurred_at: new Date(slot_at.getTime() + 30 * 60 * 1000),
          lat: -30.5,
          lng: 116.1,
          reading_id: null,
          scheduled_slot: slot,
          slot_at,
          details: expect.objectContaining({
            timezone: TZ,
            sessionId: device.deviceId,
            lastReadingId: last.id,
            graceMinutes: 30,
          }),
        },
      ]);
    });

    it('logs nothing when the slot reading arrived within 30 minutes', async () => {
      const { device, slot } = await setUpMissedSlot();
      await receive(
        device,
        reading({ source: 'schedule', scheduledSlot: slot, fixQuality: 4 }),
        '-15 minutes',
      );
      expect(await runCheck()).toBe(0);
    });

    it('judges by server arrival, not the tablet clock', async () => {
      const { device, slot } = await setUpMissedSlot();
      // Taken on time by the tablet's clock but only received now, 40 minutes on.
      await receive(
        device,
        reading({
          source: 'schedule',
          scheduledSlot: slot,
          takenAt: new Date(Date.now() - 40 * 60 * 1000).toISOString(),
        }),
        '0 minutes',
      );
      expect(await runCheck()).toBe(1);
    });

    it('does not count a reading for a different slot or a session reading', async () => {
      const { device } = await setUpMissedSlot();
      await receive(device, reading({ source: 'session' }), '-10 minutes');
      await receive(
        device,
        reading({ source: 'schedule', scheduledSlot: '23:59' }),
        '-10 minutes',
      );
      expect(await runCheck()).toBe(1);
    });

    it.each([
      [
        'off duty',
        `UPDATE machines SET duty_status = 'off_duty' WHERE id = $1`,
      ],
      [
        'marked offline',
        `UPDATE machines SET duty_status = 'offline' WHERE id = $1`,
      ],
      ['down', `UPDATE machines SET status = 'down' WHERE id = $1`],
      [
        'without a time zone',
        `UPDATE machines SET timezone = NULL WHERE id = $1`,
      ],
      [
        'without an active session',
        `UPDATE mc_devices SET disabled_at = now() WHERE machine_id = $1`,
      ],
      [
        'whose session started after the slot',
        `UPDATE mc_devices SET paired_at = now() - interval '10 minutes' WHERE machine_id = $1`,
      ],
    ])('skips a machine %s', async (_label, sql) => {
      await setUpMissedSlot();
      await fixture.query(sql, [world.shared1.id]);
      expect(await runCheck()).toBe(0);
    });

    it('does not log a slot still inside its grace period', async () => {
      await setUpMissedSlot();
      const slot = (
        await fixture.query(
          `SELECT to_char((now() AT TIME ZONE $1) - interval '10 minutes', 'HH24:MI') AS slot`,
          [TZ],
        )
      ).rows[0].slot as string;
      await fixture.query(
        `UPDATE tenants SET gnss_schedule_times = ARRAY[$2]::varchar[] WHERE id = $1`,
        [fixture.ids.customerTenant, slot],
      );
      expect(await runCheck()).toBe(0);
    });

    it('logs without a position when the machine never reported one', async () => {
      await setUpMissedSlot();
      expect(await runCheck()).toBe(1);
      expect(await events()).toEqual([
        expect.objectContaining({ type: 'lte_error', lat: null, lng: null }),
      ]);
    });
  });
});

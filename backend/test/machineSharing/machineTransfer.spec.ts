import {
  BillingTestDatabase,
  createBillingTestDatabase,
} from '../billing/billingTestDatabase';
import {
  actorsOf,
  seedSharingWorld,
  SharingWorld,
} from './machineSharingFixtures';

const NEXT_MONTH = '2027-01-01';

// Migration 0145 over the real schema: what a transfer moves, the month the
// seller paid for, and what happens when it ends.
describe('transferring a machine', () => {
  let fixture: BillingTestDatabase;
  let world: SharingWorld;
  let actors: ReturnType<typeof actorsOf>;
  let machineId: string;

  beforeAll(async () => {
    fixture = await createBillingTestDatabase();
  });
  afterAll(() => fixture.db.close());
  beforeEach(async () => {
    await fixture.db.exec('BEGIN');
    world = await seedSharingWorld(fixture);
    actors = actorsOf(fixture, world);
    machineId = world.shared1.id;
    await fixture.query(`UPDATE machines SET site = 'P7' WHERE id = $1`, [
      machineId,
    ]);
    await fixture.query(
      `INSERT INTO billing.machine_activations (machine_id, billing_account_id, activated_on)
       SELECT $1, billing_account_id, '2026-11-12' FROM tenants WHERE id = $2`,
      [machineId, fixture.ids.customerTenant],
    );
  });
  afterEach(() => fixture.db.exec('ROLLBACK'));

  const one = async (sql: string, params: unknown[] = [machineId]) =>
    (await fixture.query(sql, params)).rows[0];

  const transfer = async (moveAllData: boolean) => {
    const { id } = await one(
      `INSERT INTO billing.machine_transfers
         (machine_id, from_tenant_id, to_tenant_id, reason, move_all_data)
       VALUES ($1, $2, $3, 'Wrong account', $4) RETURNING id`,
      [
        machineId,
        fixture.ids.customerTenant,
        fixture.ids.setUpTenant,
        moveAllData,
      ],
    );
    return one(`SELECT billing.complete_machine_transfer($1, $2, $3, NULL) AS ok`, [
      id,
      NEXT_MONTH,
      fixture.ids.setUpAdmin,
    ]);
  };

  const machine = () =>
    one(
      `SELECT tenant_id, lifecycle_state, active_until::text, asset_number, site
       FROM machines WHERE id = $1`,
    );
  const ownerOf = async (table: string) =>
    (await one(`SELECT tenant_id FROM ${table} WHERE machine_id = $1`))
      .tenant_id;
  const openIntervals = async () =>
    (
      await fixture.query(
        `SELECT activated_on::text FROM billing.machine_activations
         WHERE machine_id = $1 AND billing_end IS NULL AND deleted_at IS NULL`,
        [machineId],
      )
    ).rows;
  const keep = () =>
    one(
      `SELECT billing.keep_machine_active($1, $2, billing_account_id, $3)::text AS billed_from
       FROM tenants WHERE id = $2`,
      [machineId, fixture.ids.setUpTenant, actors.techB.userId],
    );
  const endCover = async (today: string) =>
    (await one(`SELECT billing.end_carried_over_machines($1) AS n`, [today])).n;

  it('moves everything when asked to', async () => {
    await expect(transfer(true)).resolves.toEqual({ ok: true });
    await expect(machine()).resolves.toMatchObject({
      tenant_id: fixture.ids.setUpTenant,
      asset_number: 'PLANT-A1',
      site: 'P7',
    });
    await expect(ownerOf('technical_history_entries')).resolves.toBe(
      fixture.ids.setUpTenant,
    );
    await expect(ownerOf('support_cases')).resolves.toBe(
      fixture.ids.setUpTenant,
    );
  });

  it('keeps the seller records with the seller on a sale', async () => {
    await transfer(false);
    await expect(machine()).resolves.toMatchObject({
      asset_number: null,
      site: null,
    });
    await expect(ownerOf('technical_history_entries')).resolves.toBe(
      fixture.ids.customerTenant,
    );
    await expect(ownerOf('support_cases')).resolves.toBe(
      fixture.ids.customerTenant,
    );
  });

  it('arrives active until the paid month ends, without billing the buyer', async () => {
    await transfer(false);
    await expect(machine()).resolves.toMatchObject({
      lifecycle_state: 'active',
      active_until: NEXT_MONTH,
    });
    await expect(openIntervals()).resolves.toEqual([]);
    await expect(endCover('2026-12-31')).resolves.toBe(0);
    await expect(endCover(NEXT_MONTH)).resolves.toBe(1);
    await expect(machine()).resolves.toMatchObject({
      lifecycle_state: 'registered',
      active_until: null,
    });
  });

  it('bills the buyer from the day the cover ends once they keep it', async () => {
    await transfer(false);
    await expect(keep()).resolves.toEqual({ billed_from: NEXT_MONTH });
    await expect(openIntervals()).resolves.toEqual([
      { activated_on: NEXT_MONTH },
    ]);
    await expect(endCover(NEXT_MONTH)).resolves.toBe(0);
    await expect(keep()).resolves.toEqual({ billed_from: null });
  });

  it('charges nothing if a kept machine is deactivated before then', async () => {
    await transfer(false);
    await keep();
    await one(
      `SELECT billing.apply_machine_transition($1, $2, NULL, 'active', 'registered', NULL, $3, NULL, NULL, NULL) AS id`,
      [machineId, fixture.ids.setUpTenant, NEXT_MONTH],
    );
    await expect(openIntervals()).resolves.toEqual([]);
    await expect(machine()).resolves.toMatchObject({
      lifecycle_state: 'registered',
      active_until: null,
    });
  });

  it('disconnects the tablet and releases it for the new organisation', async () => {
    const device = await one(
      `INSERT INTO mc_devices (tenant_id, machine_id) VALUES ($2, $1) RETURNING id`,
      [machineId, fixture.ids.customerTenant],
    );
    await fixture.query(
      `INSERT INTO mc_tablets (field_id, password_hash, token_hash, tenant_id, device_id)
       VALUES ('123456789', 'x', 'y', $1, $2)`,
      [fixture.ids.customerTenant, device.id],
    );
    await transfer(true);
    await expect(
      one(`SELECT disabled_at IS NOT NULL AS off FROM mc_devices WHERE id = $1`, [
        device.id,
      ]),
    ).resolves.toEqual({ off: true });
    await expect(
      one(`SELECT tenant_id, device_id FROM mc_tablets WHERE field_id = $1`, [
        '123456789',
      ]),
    ).resolves.toEqual({ tenant_id: null, device_id: null });
  });
});

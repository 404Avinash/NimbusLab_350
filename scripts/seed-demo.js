// Seeds synthetic demo data so the console shows real-looking history:
// three demo tenants, running and stopped VMs, lifecycle and migration events
// spread over the last 24 hours (which drive billing and the heatmap), per-VM
// CPU load, and one auto-scaling group ready to scale out.
//
// Usage (after DATABASE_URL is set):
//   DEMO_PASSWORD='at-least-10-chars' node scripts/seed-demo.js
// Safe to run twice: it does nothing if the demo tenants already exist.
import { pool, initialize } from '../db.js';
import { hashPassword } from '../auth.js';
import { hostView, placement } from '../domain.js';

const DEMO_TENANTS = [
  {
    name: 'Demo · Python Lab',
    email: 'demo-python@nimbuslab.dev',
    vms: [['py-lab-01', 2, 4, 'Ubuntu 24.04'], ['py-lab-02', 2, 8, 'Debian 12'], ['py-notebook', 4, 8, 'Ubuntu 24.04']]
  },
  {
    name: 'Demo · Cloud Systems',
    email: 'demo-cloud@nimbuslab.dev',
    vms: [['cloud-gateway', 4, 8, 'Fedora 41'], ['cloud-db-sim', 2, 8, 'Debian 12']]
  },
  {
    name: 'Demo · Project Group 7',
    email: 'demo-group7@nimbuslab.dev',
    vms: [['g7-api', 2, 4, 'Ubuntu 24.04'], ['g7-ui', 1, 2, 'Ubuntu 24.04'], ['g7-win', 4, 8, 'Windows Server 2022']]
  }
];

const HOUR = 3600000;
const hoursAgo = (now, h) => new Date(now.getTime() - h * HOUR);

async function main() {
  const password = process.env.DEMO_PASSWORD;
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL first');
  if (!password || password.length < 10) throw new Error('Set DEMO_PASSWORD (at least 10 characters) for the demo tenant logins');

  await initialize();
  const existing = await pool.query('SELECT 1 FROM tenants WHERE name = $1', [DEMO_TENANTS[0].name]);
  if (existing.rows.length) {
    console.log('Demo data is already present. Nothing to do.');
    return;
  }

  const now = new Date();
  const passwordHash = hashPassword(password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(9172601)');
    const hostRows = (await client.query('SELECT id,name FROM hosts ORDER BY id')).rows;
    const active = [];
    const hostsNow = () => hostView(hostRows, active.map(v => ({ ...v, status: 'Running' })));
    const created = [];

    for (const tenantSpec of DEMO_TENANTS) {
      const tenant = (await client.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [tenantSpec.name])).rows[0];
      await client.query("INSERT INTO users(email,password_hash,role,tenant_id) VALUES($1,$2,'tenant',$3)", [tenantSpec.email, passwordHash, tenant.id]);

      for (const [index, [name, vcpu, ram, image]] of tenantSpec.vms.entries()) {
        // The last VM of each tenant is left stopped, so the lifecycle shows up on the dashboard.
        const stopped = index === tenantSpec.vms.length - 1;
        let host;
        try {
          host = placement(hostsNow(), vcpu, ram, 'best-fit');
        } catch {
          console.log(`Skipped ${name}: no host has room right now`);
          continue;
        }
        const createdAt = hoursAgo(now, 20 + index);
        const row = (await client.query(
          "INSERT INTO vms(name,tenant_id,vcpu,ram_gb,image,host_id,status,cpu_percent,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
          [name, tenant.id, vcpu, ram, image, host.id, stopped ? 'Stopped' : 'Running', stopped ? 0 : 20 + ((index * 37) % 70), createdAt]
        )).rows[0];
        if (!stopped) active.push({ id: row.id, host_id: host.id, vcpu, ram_gb: ram });
        created.push({ id: row.id, tenant: tenant.id, name, host: host.id, vcpu, ram, stopped, index });
      }
    }

    // Lifecycle history for each VM, spread over the last 24 hours.
    const event = (vm, kind, at, detail = {}) => client.query(
      'INSERT INTO events(vm_id,tenant_id,kind,at,detail) VALUES($1,$2,$3,$4,$5)',
      [vm.id, vm.tenant, kind, at, detail]
    );
    const hostCount = hostRows.length;
    for (const vm of created) {
      const previousHost = (vm.host % hostCount) + 1;
      if (vm.stopped) {
        await event(vm, 'started', hoursAgo(now, 20 + vm.index), { hostId: vm.host });
        await event(vm, 'stopped', hoursAgo(now, 5), {});
      } else if (vm.index % 2 === 0) {
        // Stays on its host, was stopped for a while, then started again.
        await event(vm, 'started', hoursAgo(now, 20 + vm.index), { hostId: vm.host });
        await event(vm, 'stopped', hoursAgo(now, 10), {});
        await event(vm, 'started', hoursAgo(now, 6), { hostId: vm.host });
      } else {
        // Started on another host and live-migrated onto its current host.
        await event(vm, 'started', hoursAgo(now, 20 + vm.index), { hostId: previousHost });
        await event(vm, 'migrated', hoursAgo(now, 8), { fromHostId: previousHost, toHostId: vm.host, automatic: false });
      }
    }

    // One auto-scaling group for the Python Lab, with a busy member so Evaluate scales it out.
    const pythonTenant = created.find(v => v.name === 'py-lab-01').tenant;
    const busy = created.find(v => v.name === 'py-lab-01');
    const group = (await client.query(
      "INSERT INTO scaling_groups(name,tenant_id,vcpu,ram_gb,image,threshold,max_size) VALUES('py-autoscale',$1,2,4,'Ubuntu 24.04',70,4) RETURNING id",
      [pythonTenant]
    )).rows[0];
    await client.query('UPDATE vms SET group_id=$2, cpu_percent=92 WHERE id=$1', [busy.id, group.id]);

    await client.query('COMMIT');
    console.log(`Seeded ${DEMO_TENANTS.length} demo tenants, ${created.length} VMs and their 24-hour history.`);
    console.log('Demo tenant logins: demo-python@nimbuslab.dev, demo-cloud@nimbuslab.dev, demo-group7@nimbuslab.dev (password from DEMO_PASSWORD).');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

main()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => pool.end());

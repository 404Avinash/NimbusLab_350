import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, initialize, transaction } from './db.js';
import { hashPassword, verifyPassword, tokenFor, requireUser, requireAdmin, seedAdmin } from './auth.js';
import { config, cpuCapacity } from './config.js';
import { HttpError, hostView, placement, billFromEvents, consolidationPlan, utilisationHeatmap, scalingDecision } from './domain.js';
import { seedDemo } from './scripts/seed-demo.js';

const app = express();
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')));
const route = fn => (req,res,next) => Promise.resolve(fn(req,res)).catch(next);
const bad = (condition, message) => { if (condition) throw new HttpError(400, message); };
const positive = (value, label) => { const n = Number(value); bad(!Number.isSafeInteger(n) || n < 1, `${label} must be a positive integer`); return n; };
async function state(db) {
  // Sequential on purpose: a transaction client runs one query at a time.
  const hosts = await db.query('SELECT id,name,powered_off FROM hosts ORDER BY id');
  const vms = await db.query("SELECT id,host_id,vcpu,ram_gb,status FROM vms WHERE status='Running'");
  const setting = await db.query("SELECT value FROM settings WHERE key='placement'");
  return { hosts: hostView(hosts.rows, vms.rows), policy: setting.rows[0].value };
}
function visible(req, vm) { if (req.user.role !== 'admin' && Number(req.user.tenant_id) !== Number(vm.tenant_id)) throw new HttpError(403, 'This VM belongs to another tenant'); }
async function event(db, vm, kind, detail = {}) { await db.query('INSERT INTO events(vm_id,tenant_id,kind,detail) VALUES($1,$2,$3,$4)', [vm.id, vm.tenant_id, kind, detail]); }
// Places and starts a VM. Used by VM creation and by auto-scaling groups.
async function launchVm(db, { name, tenant, vcpu, ram, image, groupId = null }) {
  const { hosts, policy } = await state(db);
  const host = placement(hosts, vcpu, ram, policy);
  await db.query('UPDATE hosts SET powered_off=false WHERE id=$1', [host.id]);
  const { rows } = await db.query("INSERT INTO vms(name,tenant_id,vcpu,ram_gb,image,host_id,status,group_id) VALUES($1,$2,$3,$4,$5,$6,'Running',$7) RETURNING *", [name, tenant, vcpu, ram, image, host.id, groupId]);
  await event(db, rows[0], 'started', { hostId: host.id });
  return rows[0];
}

app.get('/health', route(async (req,res) => {
  await pool.query('SELECT 1');
  res.json({ roll_no: process.env.ROLL_NO || 'set-ROLL_NO', problem: 1, commit: process.env.GIT_COMMIT || 'local' });
}));
app.post('/api/register', route(async (req,res) => {
  const { email, password, tenantName } = req.body;
  bad(typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email), 'Enter a valid email');
  bad(typeof password !== 'string' || password.length < 10, 'Password must have at least 10 characters');
  bad(typeof tenantName !== 'string' || !tenantName.trim() || tenantName.length > 80, 'Enter a tenant name');
  const user = await transaction(async db => {
    const t = await db.query('INSERT INTO tenants(name) VALUES($1) RETURNING id', [tenantName.trim()]);
    const u = await db.query("INSERT INTO users(email,password_hash,role,tenant_id) VALUES($1,$2,'tenant',$3) RETURNING id,email,role,tenant_id", [email.toLowerCase(), hashPassword(password), t.rows[0].id]);
    return u.rows[0];
  });
  res.status(201).json({ token: tokenFor(user), user });
}));
app.post('/api/login', route(async (req,res) => {
  const { rows } = await pool.query('SELECT * FROM users WHERE email=$1', [String(req.body.email || '').toLowerCase()]);
  if (!rows[0] || !verifyPassword(String(req.body.password || ''), rows[0].password_hash)) throw new HttpError(401, 'Invalid email or password');
  const { password_hash, ...user } = rows[0];
  res.json({ token: tokenFor(user), user });
}));
app.get('/api/me', requireUser, route(async (req,res) => res.json(req.user)));
app.get('/api/config', requireUser, route(async (req,res) => {
  const { policy } = await state(pool);
  res.json({ ...config, cpuCapacity, placement: policy });
}));
app.get('/api/hosts', requireUser, route(async (req,res) => res.json((await state(pool)).hosts)));
app.get('/api/vms', requireUser, route(async (req,res) => {
  const params = req.user.role === 'admin' ? [] : [req.user.tenant_id];
  const where = params.length ? 'WHERE v.tenant_id=$1' : '';
  const { rows } = await pool.query(`SELECT v.*,t.name tenant_name,h.name host_name FROM vms v JOIN tenants t ON t.id=v.tenant_id LEFT JOIN hosts h ON h.id=v.host_id ${where} ORDER BY v.id DESC`, params);
  res.json(rows);
}));
app.get('/api/tenants', requireUser, requireAdmin, route(async (req,res) => res.json((await pool.query('SELECT id,name FROM tenants ORDER BY name')).rows)));
app.post('/api/vms', requireUser, route(async (req,res) => {
  const { name, image } = req.body;
  const vcpu = positive(req.body.vcpu, 'vCPU'), ram = positive(req.body.ramGb, 'RAM');
  bad(typeof name !== 'string' || !name.trim() || name.length > 80, 'Enter a VM name');
  bad(!config.images.includes(image), 'Choose an OS image from the catalogue');
  const tenant = req.user.role === 'admin' ? positive(req.body.tenantId, 'tenant ID') : Number(req.user.tenant_id);
  const vm = await transaction(db => launchVm(db, { name: name.trim(), tenant, vcpu, ram, image }));
  res.status(201).json(vm);
}));
app.patch('/api/vms/:id', requireUser, route(async (req,res) => {
  const id = positive(req.params.id, 'VM ID');
  const { action } = req.body;
  bad(!['start','stop','terminate','migrate','load'].includes(action), 'Action must be start, stop, terminate, migrate or load');
  if (action === 'migrate' && req.user.role !== 'admin') throw new HttpError(403, 'Only admins can migrate VMs');
  const vm = await transaction(async db => {
    const { rows } = await db.query('SELECT * FROM vms WHERE id=$1 FOR UPDATE', [id]);
    const vm = rows[0]; if (!vm) throw new HttpError(404, 'VM not found'); visible(req, vm);
    if (vm.status === 'Terminated') throw new HttpError(409, 'Terminated VMs cannot be changed');
    if (action === 'stop') {
      if (vm.status !== 'Running') throw new HttpError(409, 'VM is already stopped');
      await db.query("UPDATE vms SET status='Stopped' WHERE id=$1", [id]); await event(db,vm,'stopped');
    } else if (action === 'start') {
      if (vm.status !== 'Stopped') throw new HttpError(409, 'VM is already running');
      const { hosts, policy } = await state(db);
      const current = hosts.find(h => h.id === vm.host_id);
      let host = current && current.freeCpu >= vm.vcpu && current.freeRam >= vm.ram_gb ? current : placement(hosts,vm.vcpu,vm.ram_gb,policy,vm.host_id);
      await db.query('UPDATE hosts SET powered_off=false WHERE id=$1', [host.id]);
      await db.query("UPDATE vms SET status='Running',host_id=$2 WHERE id=$1", [id,host.id]);
      if (host.id !== vm.host_id) await event(db,vm,'migrated',{ fromHostId: vm.host_id, toHostId: host.id, automatic: true });
      await event(db,vm,'started',{ hostId: host.id });
    } else if (action === 'terminate') {
      await db.query("UPDATE vms SET status='Terminated' WHERE id=$1", [id]);
      await event(db,vm,'terminated');
    } else if (action === 'load') {
      const pct = Number(req.body.cpuPercent);
      bad(!Number.isInteger(pct) || pct < 0 || pct > 100, 'CPU must be a whole percentage from 0 to 100');
      if (vm.status !== 'Running') throw new HttpError(409, 'Only running VMs have CPU load');
      await db.query('UPDATE vms SET cpu_percent=$2 WHERE id=$1', [id, pct]);
    } else {
      if (vm.status !== 'Running') throw new HttpError(409, 'Only running VMs can migrate');
      const targetId = positive(req.body.targetHostId, 'target host ID');
      if (targetId === vm.host_id) throw new HttpError(409, 'VM is already on that host');
      const { hosts } = await state(db);
      const target = hosts.find(h => h.id === targetId);
      if (!target) throw new HttpError(404, 'Target host not found');
      if (target.freeCpu < vm.vcpu || target.freeRam < vm.ram_gb) throw new HttpError(409, `Host ${targetId} lacks ${target.freeCpu < vm.vcpu ? 'vCPU' : 'free RAM'}`);
      await db.query('UPDATE hosts SET powered_off=false WHERE id=$1', [targetId]);
      await db.query('UPDATE vms SET host_id=$2 WHERE id=$1', [id,targetId]);
      await event(db,vm,'migrated',{ fromHostId: vm.host_id, toHostId: targetId, automatic: false });
    }
    return (await db.query('SELECT * FROM vms WHERE id=$1',[id])).rows[0];
  });
  res.json(vm);
}));
app.get('/api/tenants/:id/bill', requireUser, route(async (req,res) => {
  const id = positive(req.params.id, 'tenant ID');
  if (req.user.role !== 'admin' && id !== Number(req.user.tenant_id)) throw new HttpError(403, 'This bill belongs to another tenant');
  const [tenant,vms,events] = await Promise.all([
    pool.query('SELECT id,name FROM tenants WHERE id=$1',[id]),
    pool.query('SELECT id,name,vcpu,ram_gb FROM vms WHERE tenant_id=$1 ORDER BY id',[id]),
    pool.query('SELECT vm_id,kind,at,id FROM events WHERE tenant_id=$1 ORDER BY at,id',[id])
  ]);
  if (!tenant.rows[0]) throw new HttpError(404, 'Tenant not found');
  res.json({ tenant: tenant.rows[0], ...billFromEvents(vms.rows,events.rows) });
}));
app.get('/api/events', requireUser, route(async (req,res) => {
  const params = req.user.role === 'admin' ? [] : [req.user.tenant_id];
  const { rows } = await pool.query(`SELECT e.*,v.name vm_name FROM events e JOIN vms v ON v.id=e.vm_id ${params.length ? 'WHERE e.tenant_id=$1' : ''} ORDER BY e.at DESC,e.id DESC LIMIT 100`,params);
  res.json(rows);
}));
app.patch('/api/settings/placement', requireUser, requireAdmin, route(async (req,res) => {
  bad(!['best-fit','first-fit'].includes(req.body.policy), 'Policy must be best-fit or first-fit');
  await pool.query("UPDATE settings SET value=$1 WHERE key='placement'",[req.body.policy]);
  res.json({ placement: req.body.policy });
}));

// Bonus: consolidation. Admin only. Pass { "dryRun": true } to preview.
app.post('/api/consolidate', requireUser, requireAdmin, route(async (req,res) => {
  const dryRun = req.body?.dryRun === true;
  const plan = await transaction(async db => {
    const { hosts } = await state(db);
    const running = (await db.query("SELECT id,tenant_id,host_id,vcpu,ram_gb,status FROM vms WHERE status='Running'")).rows;
    const result = consolidationPlan(hosts, running);
    if (!dryRun) {
      for (const m of result.moves) {
        await db.query('UPDATE vms SET host_id=$2 WHERE id=$1', [m.vmId, m.toHostId]);
        await event(db, { id: m.vmId, tenant_id: m.tenantId }, 'migrated', { fromHostId: m.fromHostId, toHostId: m.toHostId, automatic: true, consolidation: true });
      }
      if (result.poweredOffHostIds.length) await db.query('UPDATE hosts SET powered_off=true WHERE id = ANY($1::int[])', [result.poweredOffHostIds]);
    }
    return result;
  });
  res.json({ dryRun, moves: plan.moves, poweredOffHostIds: plan.poweredOffHostIds, savedWatts: plan.savedWatts });
}));

// Bonus: utilisation heatmap, one row per host and one cell per hour.
app.get('/api/heatmap', requireUser, route(async (req,res) => {
  const hours = Math.min(168, Math.max(1, Number(req.query.hours) || 24));
  const { hosts } = await state(pool);
  const [vms, events] = await Promise.all([
    pool.query('SELECT id,vcpu,ram_gb FROM vms'),
    pool.query('SELECT id,vm_id,kind,at,detail FROM events ORDER BY at,id')
  ]);
  res.json(utilisationHeatmap({ hosts, vms: vms.rows, events: events.rows, hours }));
}));

// Bonus: auto-scaling groups. Each group creates its first VM on creation.
app.get('/api/groups', requireUser, route(async (req,res) => {
  const params = req.user.role === 'admin' ? [] : [req.user.tenant_id];
  const where = params.length ? 'WHERE g.tenant_id=$1' : '';
  const { rows } = await pool.query(`SELECT g.*,(SELECT count(*) FROM vms v WHERE v.group_id=g.id AND v.status='Running')::int AS running FROM scaling_groups g ${where} ORDER BY g.id DESC`, params);
  res.json(rows);
}));
app.post('/api/groups', requireUser, route(async (req,res) => {
  const { name, image, threshold, maxSize } = req.body;
  const vcpu = positive(req.body.vcpu, 'vCPU'), ram = positive(req.body.ramGb, 'RAM');
  bad(typeof name !== 'string' || !name.trim() || name.length > 60, 'Enter a group name');
  bad(!config.images.includes(image), 'Choose an OS image from the catalogue');
  const pct = Number(threshold);
  bad(!Number.isInteger(pct) || pct < 1 || pct > 100, 'Threshold must be a CPU percentage from 1 to 100');
  const max = positive(maxSize, 'max size');
  bad(max > 20, 'Max size is 20 VMs');
  const tenant = req.user.role === 'admin' ? positive(req.body.tenantId, 'tenant ID') : Number(req.user.tenant_id);
  const group = await transaction(async db => {
    const { rows } = await db.query('INSERT INTO scaling_groups(name,tenant_id,vcpu,ram_gb,image,threshold,max_size) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *', [name.trim(), tenant, vcpu, ram, image, pct, max]);
    const g = rows[0];
    const firstVm = await launchVm(db, { name: `${g.name}-1`, tenant, vcpu, ram, image, groupId: g.id });
    return { ...g, firstVm };
  });
  res.status(201).json(group);
}));
// Checks the group's average CPU and adds one VM from its template if it is above the threshold.
// Call it from the console, or from any scheduler that posts here on a timer.
app.post('/api/groups/:id/evaluate', requireUser, route(async (req,res) => {
  const id = positive(req.params.id, 'group ID');
  const result = await transaction(async db => {
    const { rows } = await db.query('SELECT * FROM scaling_groups WHERE id=$1', [id]);
    const g = rows[0]; if (!g) throw new HttpError(404, 'Group not found');
    if (req.user.role !== 'admin' && Number(req.user.tenant_id) !== Number(g.tenant_id)) throw new HttpError(403, 'This group belongs to another tenant');
    const members = (await db.query('SELECT id,status,cpu_percent FROM vms WHERE group_id=$1', [id])).rows;
    const decision = scalingDecision({ members, threshold: g.threshold, maxSize: g.max_size });
    if (decision.action !== 'scale-out') return { decision };
    const vm = await launchVm(db, { name: `${g.name}-${members.length + 1}`, tenant: g.tenant_id, vcpu: g.vcpu, ram: g.ram_gb, image: g.image, groupId: g.id });
    return { decision, vm };
  });
  res.json(result);
}));

app.use((error,req,res,next) => {
  if (error.code === '23505') return res.status(409).json({ error: 'Email or tenant name already exists' });
  if (error.code === '23503') return res.status(404).json({ error: 'Tenant not found' });
  if (error.status) return res.status(error.status).json({ error: error.message });
  console.error(error); res.status(500).json({ error: 'Server error' });
});
if (!process.env.DATABASE_URL || !process.env.SESSION_SECRET) throw new Error('Set DATABASE_URL and SESSION_SECRET');
await initialize(); await seedAdmin();
// Optional demo data for the live site. Set DEMO_SEED=1 (and DEMO_PASSWORD) to seed once;
// the seed does nothing when the demo tenants already exist, so restarts are safe.
if (process.env.DEMO_SEED === '1') {
  try {
    const result = await seedDemo({ password: process.env.DEMO_PASSWORD });
    console.log(result.seeded ? `Demo data seeded: ${result.vms} VMs` : `Demo data skipped: ${result.reason}`);
  } catch (error) {
    console.error(`Demo seed failed: ${error.message}`);
  }
}
app.listen(process.env.PORT || 3000, () => console.log(`NimbusLab listening on ${process.env.PORT || 3000}`));

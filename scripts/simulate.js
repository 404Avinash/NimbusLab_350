// Keeps the console moving: creates, starts, stops, loads, migrates and terminates
// demo VMs through the public API, so the event trail, billing, heatmap and
// scaling groups change while the page is open. Run it on demand, not as a service.
//
// Usage (after `npm run seed:demo`):
//   SIM_URL=https://nimbuslab-4oz4.onrender.com ADMIN_EMAIL=... ADMIN_PASSWORD=... DEMO_PASSWORD=... node scripts/simulate.js
// Optional: SIM_INTERVAL_MS (default 15000). Stop with Ctrl+C.
const BASE = (process.env.SIM_URL || 'http://localhost:3000').replace(/\/$/, '');
const INTERVAL = Number(process.env.SIM_INTERVAL_MS || 15000);
const DEMO_USERS = ['demo-python@nimbuslab.dev', 'demo-cloud@nimbuslab.dev', 'demo-group7@nimbuslab.dev'];
const IMAGES = ['Ubuntu 24.04', 'Debian 12', 'Fedora 41', 'Windows Server 2022'];
const MAX_VMS_PER_TENANT = 10;

const pick = list => list[Math.floor(Math.random() * list.length)];
const stamp = () => new Date().toLocaleTimeString('en-IN', { hour12: false });

async function call(token, path, options = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
async function login(email, password) {
  return (await call(null, '/api/login', { method: 'POST', body: JSON.stringify({ email, password }) })).token;
}

async function tick() {
  const roll = Math.random();
  const email = pick(DEMO_USERS);
  const token = await login(email, process.env.DEMO_PASSWORD);
  const me = await call(token, '/api/me');
  const vms = await call(token, '/api/vms');
  const running = vms.filter(v => v.status === 'Running');
  const stopped = vms.filter(v => v.status === 'Stopped');
  const live = vms.filter(v => v.status !== 'Terminated');

  if (roll < 0.25 && live.length < MAX_VMS_PER_TENANT) {
    const name = `sim-${Math.random().toString(36).slice(2, 6)}`;
    const size = pick([[1, 2], [2, 4], [2, 8], [4, 8]]);
    const vm = await call(token, '/api/vms', { method: 'POST', body: JSON.stringify({ name, vcpu: size[0], ramGb: size[1], image: pick(IMAGES) }) });
    return `${me.email}: created ${vm.name} (${size[0]} vCPU, ${size[1]} GB)`;
  }
  if (roll < 0.45 && running.length) {
    const vm = pick(running);
    await call(token, `/api/vms/${vm.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'load', cpuPercent: Math.round(5 + Math.random() * 90) }) });
    return `${me.email}: set ${vm.name} load`;
  }
  if (roll < 0.6 && running.length) {
    const vm = pick(running);
    await call(token, `/api/vms/${vm.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'stop' }) });
    return `${me.email}: stopped ${vm.name}`;
  }
  if (roll < 0.75 && stopped.length) {
    const vm = pick(stopped);
    const moved = await call(token, `/api/vms/${vm.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'start' }) });
    return `${me.email}: started ${vm.name} on host ${moved.host_id}`;
  }
  if (roll < 0.8 && stopped.length > 2) {
    const vm = pick(stopped);
    await call(token, `/api/vms/${vm.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'terminate' }) });
    return `${me.email}: terminated ${vm.name}`;
  }
  if (roll < 0.9) {
    const groups = await call(token, '/api/groups');
    if (groups.length) {
      const group = pick(groups);
      const result = await call(token, `/api/groups/${group.id}/evaluate`, { method: 'POST' });
      return `${me.email}: evaluated ${group.name}: ${result.decision.action}`;
    }
  }
  // Admin-only actions: a live migration, and sometimes a consolidation pass.
  const admin = await call(await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD), '/api/vms');
  const movable = admin.filter(v => v.status === 'Running');
  if (movable.length && Math.random() < 0.5) {
    const vm = pick(movable);
    const hosts = await call(token, '/api/hosts');
    const target = hosts.find(h => h.id !== vm.host_id && !h.poweredOff && h.freeCpu >= vm.vcpu && h.freeRam >= vm.ram_gb);
    if (target) {
      await call(await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD), `/api/vms/${vm.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'migrate', targetHostId: target.id }) });
      return `admin: migrated ${vm.name} to host ${target.id}`;
    }
  }
  if (Math.random() < 0.1) {
    const result = await call(await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD), '/api/consolidate', { method: 'POST', body: JSON.stringify({}) });
    return `admin: consolidated, ${result.moves.length} move(s), ${result.poweredOffHostIds.length} host(s) off`;
  }
  return 'idle';
}

async function main() {
  for (const key of ['ADMIN_EMAIL', 'ADMIN_PASSWORD', 'DEMO_PASSWORD']) {
    if (!process.env[key]) throw new Error(`Set ${key}`);
  }
  console.log(`Simulating demo activity against ${BASE} every ${INTERVAL / 1000}s. Press Ctrl+C to stop.`);
  let stopping = false;
  process.on('SIGINT', () => { stopping = true; console.log('\nStopping simulator.'); });
  while (!stopping) {
    try {
      console.log(`[${stamp()}] ${await tick()}`);
    } catch (error) {
      console.log(`[${stamp()}] skipped: ${error.message}`);
    }
    await new Promise(resolve => setTimeout(resolve, INTERVAL));
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

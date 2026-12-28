import { config, cpuCapacity } from './config.js';

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
export function hostView(hosts, vms) {
  return hosts.map(h => {
    const active = vms.filter(v => Number(v.host_id) === Number(h.id) && v.status === 'Running');
    const usedCpu = active.reduce((n, v) => n + v.vcpu, 0);
    const usedRam = active.reduce((n, v) => n + v.ram_gb, 0);
    return { ...h, poweredOff: Boolean(h.powered_off), physicalCores: config.physicalCores, virtualCores: cpuCapacity, ramGb: config.ramGb, usedCpu, usedRam, freeCpu: cpuCapacity - usedCpu, freeRam: config.ramGb - usedRam, runningVms: active.length };
  });
}
export function placement(hosts, vcpu, ramGb, policy, excludedHost = null) {
  const candidates = hosts.filter(h => Number(h.id) !== Number(excludedHost) && h.freeCpu >= vcpu && h.freeRam >= ramGb);
  if (!candidates.length) {
    const maxCpu = Math.max(0, ...hosts.filter(h => Number(h.id) !== Number(excludedHost)).map(h => h.freeCpu));
    const maxRam = Math.max(0, ...hosts.filter(h => Number(h.id) !== Number(excludedHost)).map(h => h.freeRam));
    const reason = maxRam < ramGb ? `no host has ${ramGb} GB free RAM` : maxCpu < vcpu ? `no host has ${vcpu} free vCPU` : 'no host has enough free CPU and RAM together';
    throw new HttpError(409, reason);
  }
  if (policy === 'first-fit') return candidates.sort((a,b) => a.id-b.id)[0];
  return candidates.sort((a,b) => (a.freeCpu-vcpu)+(a.freeRam-ramGb)-(b.freeCpu-vcpu)-(b.freeRam-ramGb) || a.id-b.id)[0];
}
export function billFromEvents(vms, events, now = new Date()) {
  let total = 0;
  const lines = vms.map(vm => {
    let opened = null, hours = 0;
    for (const event of events.filter(e => Number(e.vm_id) === Number(vm.id))) {
      if (event.kind === 'started' && opened === null) opened = new Date(event.at);
      if ((event.kind === 'stopped' || event.kind === 'terminated') && opened !== null) { hours += Math.max(0, (new Date(event.at)-opened)/3600000); opened = null; }
    }
    if (opened !== null) hours += Math.max(0, (now-opened)/3600000);
    const amount = hours * (vm.vcpu * config.cpuRatePerHour + vm.ram_gb * config.ramRatePerHour);
    total += amount;
    return { vmId: vm.id, name: vm.name, runningHours: Number(hours.toFixed(4)), amount: Number(amount.toFixed(2)) };
  });
  return { currency: 'INR', cpuRatePerHour: config.cpuRatePerHour, ramRatePerHour: config.ramRatePerHour, total: Number(total.toFixed(2)), lines };
}

// Bonus: consolidation. Empties the least-loaded hosts by packing their VMs
// onto hosts that already run work. A host is emptied only if all of its VMs
// fit elsewhere; otherwise it is left untouched. Empty hosts are powered off.
// `hosts` comes from hostView(); `runningVms` are Running VMs with host_id.
function cloneWork(state) {
  return new Map([...state].map(([id, h]) => [id, { ...h, vms: [...h.vms] }]));
}
function moveVm(state, src, target, vm) {
  src.vms = src.vms.filter(v => Number(v.id) !== Number(vm.id));
  src.usedCpu -= vm.vcpu; src.freeCpu += vm.vcpu; src.usedRam -= vm.ram_gb; src.freeRam += vm.ram_gb;
  target.vms = [...target.vms, vm];
  target.usedCpu += vm.vcpu; target.freeCpu -= vm.vcpu; target.usedRam += vm.ram_gb; target.freeRam -= vm.ram_gb;
}
export function consolidationPlan(hosts, runningVms) {
  const initial = new Map(hosts.map(h => [Number(h.id), { id: Number(h.id), freeCpu: h.freeCpu, freeRam: h.freeRam, usedCpu: h.usedCpu, usedRam: h.usedRam, poweredOff: Boolean(h.poweredOff), vms: [] }]));
  for (const vm of runningVms) initial.get(Number(vm.host_id))?.vms.push(vm);
  let state = initial;
  const moves = [];
  const sources = [...initial.values()].filter(h => h.vms.length).sort((a, b) => a.usedCpu - b.usedCpu || a.id - b.id);
  for (const source of sources) {
    const work = cloneWork(state);
    const src = work.get(source.id);
    if (!src.vms.length) continue;
    const localMoves = [];
    let emptied = true;
    for (const vm of [...src.vms].sort((a, b) => b.vcpu - a.vcpu || b.ram_gb - a.ram_gb || Number(a.id) - Number(b.id))) {
      const target = [...work.values()]
        .filter(t => t.id !== src.id && t.vms.length > 0 && t.freeCpu >= vm.vcpu && t.freeRam >= vm.ram_gb)
        .sort((a, b) => b.usedCpu - a.usedCpu || a.id - b.id)[0];
      if (!target) { emptied = false; break; }
      moveVm(work, src, target, vm);
      localMoves.push({ vmId: Number(vm.id), tenantId: Number(vm.tenant_id), fromHostId: src.id, toHostId: target.id });
    }
    if (emptied) { state = work; moves.push(...localMoves); }
  }
  const poweredOffHostIds = [...state.values()].filter(h => h.vms.length === 0).map(h => h.id);
  const alreadyOff = hosts.filter(h => h.poweredOff).length;
  const savedHosts = Math.max(0, poweredOffHostIds.length - alreadyOff);
  return { moves, poweredOffHostIds, savedWatts: savedHosts * config.hostPowerWatts };
}

// Bonus: utilisation heatmap. Rebuilds where each Running period ran from the
// event log, then sums vCPU-hours per host per hour and divides by host vCPU capacity.
export function utilisationHeatmap({ hosts, vms, events, now = new Date(), hours = 24 }) {
  const end = now.getTime();
  const start = end - hours * 3600000;
  const vmById = new Map(vms.map(v => [Number(v.id), v]));
  const intervals = [];
  const open = new Map();
  const ordered = [...events].sort((a, b) => new Date(a.at) - new Date(b.at) || Number(a.id) - Number(b.id));
  for (const e of ordered) {
    const vmId = Number(e.vm_id), t = new Date(e.at).getTime();
    const cur = open.get(vmId);
    if (e.kind === 'started') open.set(vmId, { hostId: Number(e.detail?.hostId), from: t });
    else if (e.kind === 'migrated' && cur) { intervals.push({ vmId, hostId: cur.hostId, from: cur.from, to: t }); open.set(vmId, { hostId: Number(e.detail?.toHostId), from: t }); }
    else if ((e.kind === 'stopped' || e.kind === 'terminated') && cur) { intervals.push({ vmId, hostId: cur.hostId, from: cur.from, to: t }); open.delete(vmId); }
  }
  for (const [vmId, cur] of open) intervals.push({ vmId, hostId: cur.hostId, from: cur.from, to: end });
  const cells = new Map(hosts.map(h => [Number(h.id), new Array(hours).fill(0)]));
  for (const iv of intervals) {
    const vm = vmById.get(iv.vmId), row = cells.get(iv.hostId);
    if (!vm || !row) continue;
    const a = Math.max(iv.from, start), b = Math.min(iv.to, end);
    if (b <= a) continue;
    const first = Math.floor((a - start) / 3600000), last = Math.min(hours - 1, Math.floor((b - start) / 3600000));
    for (let i = first; i <= last; i++) {
      const bucketStart = start + i * 3600000, bucketEnd = bucketStart + 3600000;
      const overlapHours = Math.max(0, Math.min(b, bucketEnd) - Math.max(a, bucketStart)) / 3600000;
      row[i] += vm.vcpu * overlapHours;
    }
  }
  return {
    hours: Array.from({ length: hours }, (_, i) => new Date(start + i * 3600000).toISOString()),
    rows: hosts.map(h => ({ hostId: Number(h.id), name: h.name, cells: cells.get(Number(h.id)).map(v => Number(Math.min(1, v / cpuCapacity).toFixed(4))) }))
  };
}

// Bonus: auto-scaling. Decides whether a group adds one VM from its template.
export function scalingDecision({ members, threshold, maxSize }) {
  const running = members.filter(m => m.status === 'Running');
  const average = running.length ? running.reduce((n, m) => n + Number(m.cpu_percent), 0) / running.length : 0;
  if (running.length >= maxSize) return { action: 'none', reason: 'group is at its maximum size', average: Number(average.toFixed(1)), running: running.length };
  if (average > threshold) return { action: 'scale-out', average: Number(average.toFixed(1)), running: running.length };
  return { action: 'none', reason: `average CPU ${average.toFixed(1)}% is not above the ${threshold}% threshold`, average: Number(average.toFixed(1)), running: running.length };
}

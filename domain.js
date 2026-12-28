import { config, cpuCapacity } from './config.js';

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
export function hostView(hosts, vms) {
  return hosts.map(h => {
    const active = vms.filter(v => Number(v.host_id) === Number(h.id) && v.status === 'Running');
    const usedCpu = active.reduce((n, v) => n + v.vcpu, 0);
    const usedRam = active.reduce((n, v) => n + v.ram_gb, 0);
    return { ...h, physicalCores: config.physicalCores, virtualCores: cpuCapacity, ramGb: config.ramGb, usedCpu, usedRam, freeCpu: cpuCapacity - usedCpu, freeRam: config.ramGb - usedRam, runningVms: active.length };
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

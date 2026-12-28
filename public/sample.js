/*
 * Sample activity: a small fleet that moves on its own, running entirely in the browser.
 * It never talks to the API and stores nothing. The console labels it as sample data.
 * Placement follows the same Best-Fit rule as the server (domain.js).
 */
(function () {
  const HOSTS = [1, 2, 3, 4].map(id => ({ id, name: `Host ${id}`, physicalCores: 16, virtualCores: 24, ramGb: 32 }));
  const TENANTS = [{ id: 1, name: 'Python Lab' }, { id: 2, name: 'Data Systems' }, { id: 3, name: 'Cloud Security Club' }];
  const CATALOGUE = [
    ['ubuntu-web-04', 'Ubuntu 24.04', 1, 4, 8],
    ['debian-db-sandbox', 'Debian 12', 2, 6, 12],
    ['win2022-ad-lab', 'Windows Server 2022', 1, 2, 4],
    ['fedora-ci-runner', 'Fedora 41', 2, 2, 4],
    ['ubuntu-ml-train-02', 'Ubuntu 24.04', 3, 8, 16],
    ['debian-cache-03', 'Debian 12', 3, 2, 4],
    ['ubuntu-jupyter-08', 'Ubuntu 24.04', 1, 4, 8],
    ['win2022-iis-test', 'Windows Server 2022', 2, 2, 4],
    ['fedora-api-canary', 'Fedora 41', 3, 1, 2],
    ['ubuntu-scratch-12', 'Ubuntu 24.04', 1, 1, 2]
  ];
  const KINDS = ['started', 'stopped', 'migrated', 'terminated'];

  // Small deterministic PRNG so the same seed always replays the same history.
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createFleet({ seed = 7, historyHours = 24, now = Date.now() } = {}) {
    const random = rng(seed);
    const pick = list => list[Math.floor(random() * list.length)];
    const vms = CATALOGUE.map(([name, image, tenantId, vcpu, ram], i) => ({
      id: i + 1, name, image, tenant_id: tenantId, tenant_name: TENANTS.find(t => t.id === tenantId).name,
      vcpu, ram_gb: ram, host_id: null, host_name: null, status: 'Stopped'
    }));
    const events = [];
    let nextEventId = 1;
    let clock = now - historyHours * 3600e3;

    const usage = hostId => vms.filter(v => v.status === 'Running' && v.host_id === hostId)
      .reduce((n, v) => ({ cpu: n.cpu + v.vcpu, ram: n.ram + v.ram_gb }), { cpu: 0, ram: 0 });
    const cpuCap = HOSTS[0].virtualCores;

    // Best-Fit: the host that would be left with the least room after placement.
    function place(vm, exclude = null) {
      const candidates = HOSTS.filter(h => h.id !== exclude).map(h => {
        const u = usage(h.id);
        return { h, freeCpu: cpuCap - u.cpu, freeRam: h.ramGb - u.ram };
      }).filter(c => c.freeCpu >= vm.vcpu && c.freeRam >= vm.ram_gb);
      if (!candidates.length) return null;
      candidates.sort((a, b) => (a.freeCpu - vm.vcpu) + (a.freeRam - vm.ram_gb) - ((b.freeCpu - vm.vcpu) + (b.freeRam - vm.ram_gb)) || a.h.id - b.h.id);
      return candidates[0].h.id;
    }

    function record(vm, kind, at) {
      events.push({ id: nextEventId++, vm_id: vm.id, vm_name: vm.name, tenant_id: vm.tenant_id, kind, at: new Date(at).toISOString() });
    }

    // Apply one lifecycle action to the fleet. Returns the event kind, or null if nothing could happen.
    function act(at) {
      const stopped = vms.filter(v => v.status === 'Stopped');
      const running = vms.filter(v => v.status === 'Running');
      const roll = random();
      if (stopped.length && (roll < 0.45 || !running.length)) {
        const vm = pick(stopped);
        const host = place(vm);
        if (host === null) return null;
        vm.status = 'Running'; vm.host_id = host; vm.host_name = `Host ${host}`;
        record(vm, 'started', at);
        return 'started';
      }
      if (running.length && roll < 0.7) {
        const vm = pick(running);
        vm.status = 'Stopped';
        record(vm, 'stopped', at);
        return 'stopped';
      }
      if (running.length) {
        const vm = pick(running);
        const target = place(vm, vm.host_id);
        if (target === null) return null;
        vm.host_id = target; vm.host_name = `Host ${target}`;
        record(vm, 'migrated', at);
        return 'migrated';
      }
      return null;
    }

    // Seed history across the window so charts and the audit feed have shape from the first render.
    const steps = Math.round(historyHours * 1.6);
    for (let i = 0; i < steps * 3; i++) {
      clock += (historyHours * 3600e3 / (steps * 3)) * (0.5 + random());
      if (clock > now) break;
      act(clock);
    }

    function snapshot() {
      const hosts = HOSTS.map(h => {
        const active = vms.filter(v => v.status === 'Running' && v.host_id === h.id);
        const usedCpu = active.reduce((n, v) => n + v.vcpu, 0);
        const usedRam = active.reduce((n, v) => n + v.ram_gb, 0);
        return { ...h, virtualCores: cpuCap, usedCpu, usedRam, freeCpu: cpuCap - usedCpu, freeRam: h.ramGb - usedRam, runningVms: active.length };
      });
      return {
        hosts,
        vms: vms.map(v => ({ ...v })),
        events: events.slice(-100).reverse()
      };
    }

    // Advance one step, timestamped now, so the live charts move.
    function tick() {
      act(Date.now());
      return snapshot();
    }

    return { tick, snapshot, kinds: KINDS };
  }

  window.NimbusSample = { create: createFleet };
})();

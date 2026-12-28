import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostView, consolidationPlan, utilisationHeatmap, scalingDecision } from '../domain.js';

test('consolidation empties the least-loaded hosts and powers them off', () => {
  const hosts = hostView([{ id: 1, name: 'Host 1' }, { id: 2, name: 'Host 2' }, { id: 3, name: 'Host 3' }], []);
  const vms = [
    { id: 1, tenant_id: 1, host_id: 1, vcpu: 2, ram_gb: 4, status: 'Running' },
    { id: 2, tenant_id: 1, host_id: 2, vcpu: 4, ram_gb: 8, status: 'Running' },
    { id: 3, tenant_id: 1, host_id: 3, vcpu: 6, ram_gb: 8, status: 'Running' }
  ];
  const plan = consolidationPlan(hostView(hosts, vms), vms);
  assert.deepEqual(plan.moves.map(m => [m.vmId, m.toHostId]), [[1, 3], [2, 3]]);
  assert.deepEqual(plan.poweredOffHostIds, [1, 2]);
  assert.equal(plan.savedWatts, 300);
});

test('consolidation leaves a host alone when its VMs cannot all move', () => {
  const hosts = hostView([{ id: 1, name: 'Host 1' }, { id: 2, name: 'Host 2' }], []);
  const vms = [
    { id: 1, tenant_id: 1, host_id: 1, vcpu: 12, ram_gb: 20, status: 'Running' },
    { id: 2, tenant_id: 1, host_id: 2, vcpu: 12, ram_gb: 20, status: 'Running' }
  ];
  const plan = consolidationPlan(hostView(hosts, vms), vms);
  assert.equal(plan.moves.length, 0);
  assert.deepEqual(plan.poweredOffHostIds, []);
});

test('heatmap turns a 30-minute 2 vCPU run into vCPU-hours over host capacity', () => {
  const hosts = hostView([{ id: 1, name: 'Host 1' }], []);
  const vms = [{ id: 1, name: 'lab', tenant_id: 1, vcpu: 2, ram_gb: 4 }];
  const events = [
    { id: 1, vm_id: 1, kind: 'started', at: '2026-01-01T00:00:00Z', detail: { hostId: 1 } },
    { id: 2, vm_id: 1, kind: 'stopped', at: '2026-01-01T00:30:00Z', detail: {} }
  ];
  const map = utilisationHeatmap({ hosts, vms, events, now: new Date('2026-01-01T02:00:00Z'), hours: 2 });
  assert.equal(map.rows[0].cells[0], 0.0417); // 1 vCPU-hour / 24 vCPU
  assert.equal(map.rows[0].cells[1], 0);
});

test('scaling adds a VM only when average CPU is above threshold and below max size', () => {
  const members = [{ status: 'Running', cpu_percent: 90 }, { status: 'Running', cpu_percent: 80 }];
  assert.equal(scalingDecision({ members, threshold: 70, maxSize: 4 }).action, 'scale-out');
  assert.equal(scalingDecision({ members, threshold: 70, maxSize: 2 }).action, 'none');
  assert.equal(scalingDecision({ members, threshold: 90, maxSize: 4 }).action, 'none');
});

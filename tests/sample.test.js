import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// sample.js is a browser script that attaches to window; load it into a sandbox.
const context = { window: {}, Date };
vm.runInNewContext(readFileSync(new URL('../public/sample.js', import.meta.url), 'utf8'), context);
const { create } = context.window.NimbusSample;

test('sample fleet never overcommits a host', () => {
  const fleet = create({ seed: 11, now: Date.UTC(2026, 11, 28) });
  for (let i = 0; i < 400; i++) {
    const { hosts } = fleet.tick();
    for (const h of hosts) {
      assert.ok(h.usedCpu <= h.virtualCores, `host ${h.id} vCPU ${h.usedCpu} exceeds ${h.virtualCores}`);
      assert.ok(h.usedRam <= h.ramGb, `host ${h.id} RAM ${h.usedRam} exceeds ${h.ramGb}`);
    }
  }
});

test('sample history covers the window and uses valid lifecycle kinds', () => {
  const now = Date.UTC(2026, 11, 28);
  const { events, vms } = create({ seed: 3, historyHours: 24, now }).snapshot();
  assert.ok(events.length > 10, 'history should have several events');
  const kinds = new Set(['started', 'stopped', 'migrated', 'terminated']);
  for (const e of events) assert.ok(kinds.has(e.kind), e.kind);
  const oldest = Math.min(...events.map(e => new Date(e.at).getTime()));
  assert.ok(oldest >= now - 24 * 3600e3 - 1, 'events fall inside the history window');
  assert.ok(vms.some(v => v.status === 'Running'), 'some VMs are running at the start');
});

test('the same seed replays the same history', () => {
  const now = Date.UTC(2026, 11, 28);
  const a = create({ seed: 5, now }).snapshot().events.map(e => `${e.vm_name}:${e.kind}:${e.at}`);
  const b = create({ seed: 5, now }).snapshot().events.map(e => `${e.vm_name}:${e.kind}:${e.at}`);
  assert.deepEqual(a, b);
});

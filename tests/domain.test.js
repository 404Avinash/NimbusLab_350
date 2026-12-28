import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostView, placement, billFromEvents } from '../domain.js';

test('capacity uses 1.5x CPU overcommit but no RAM overcommit', () => {
  const hosts = hostView([{id:1,name:'Host 1'}], [{host_id:1,vcpu:12,ram_gb:20,status:'Running'},{host_id:1,vcpu:4,ram_gb:8,status:'Stopped'}]);
  assert.equal(hosts[0].virtualCores,24);
  assert.equal(hosts[0].freeCpu,12);
  assert.equal(hosts[0].freeRam,12);
});
test('first fit and best fit choose different valid hosts', () => {
  const hosts = [{id:1,freeCpu:20,freeRam:28},{id:2,freeCpu:4,freeRam:6}];
  assert.equal(placement(hosts,2,4,'first-fit').id,1);
  assert.equal(placement(hosts,2,4,'best-fit').id,2);
});
test('placement rejects with a useful RAM reason', () => {
  assert.throws(() => placement([{id:1,freeCpu:20,freeRam:8}],2,12,'best-fit'), /no host has 12 GB free RAM/);
});
test('billing counts running periods only', () => {
  const vms=[{id:1,name:'lab',vcpu:2,ram_gb:4}];
  const events=[
    {vm_id:1,kind:'started',at:'2026-01-01T00:00:00Z'},
    {vm_id:1,kind:'stopped',at:'2026-01-01T01:00:00Z'},
    {vm_id:1,kind:'started',at:'2026-01-01T03:00:00Z'},
    {vm_id:1,kind:'terminated',at:'2026-01-01T04:00:00Z'}
  ];
  const bill=billFromEvents(vms,events,new Date('2026-01-01T10:00:00Z'));
  assert.equal(bill.lines[0].runningHours,2);
  assert.equal(bill.total,16);
});

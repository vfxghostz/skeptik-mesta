import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventsForPoint, futureEvents } from '../js/future-data.js';

test('each supported city has a dated project with a valid HTTPS source', () => {
  for (const cityId of ['almaty', 'astana', 'aktobe']) {
    assert.ok(futureEvents.some(event => event.cityId === cityId && event.status === 'plan' && Number.isInteger(event.year)));
  }
  for (const event of futureEvents) assert.equal(new URL(event.sourceUrl).protocol, 'https:');
});

test('distance filters mapped events and city context stays explicitly unlocated', () => {
  const events = eventsForPoint('astana', { lng: 71.402775, lat: 51.088722 }, 100);
  assert.equal(events.find(event => event.id === 'astana-lrt-open')?.distanceM, 0);
  assert.equal(events.find(event => event.id === 'astana-lrt-plan')?.distanceM, null);
  assert.ok(!events.some(event => event.id === 'astana-new-streets'));
  assert.ok(events.every(event => event.cityId === 'astana'));
});

test('a year horizon delays dated future plans and preserves entries with unknown dates', () => {
  const point = { lng: 57.144078, lat: 50.276363 };
  const baseline = eventsForPoint('aktobe', point, 200, 2026);
  const planned = eventsForPoint('aktobe', point, 200, 2028);
  assert.ok(!baseline.some(event => event.id === 'aktobe-saya'));
  assert.equal(planned.find(event => event.id === 'aktobe-saya')?.distanceM, 0);
  assert.equal(baseline.find(event => event.id === 'aktobe-road-plan')?.year, null);
  assert.deepEqual(eventsForPoint('aktobe', { lng: NaN, lat: point.lat }, 200), []);
});

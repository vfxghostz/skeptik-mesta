import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseGraphs, caseRouteNodes, scenarioCase } from './case';
import { assessScenario } from './assessment';
import { findRoute } from './routing';

test('scenario preserves endpoints and substitutes the officially reported eastern detour', () => {
  const directRoute = findRoute(caseGraphs.baseline, caseRouteNodes.start, caseRouteNodes.end);
  const worksRoute = findRoute(caseGraphs.works, caseRouteNodes.start, caseRouteNodes.end);
  assert.ok(directRoute);
  assert.ok(worksRoute);
  assert.deepEqual(directRoute.edgeIds, ['approach', 'restricted-segment', 'local-access']);
  assert.deepEqual(worksRoute.edgeIds, ['approach', 'eastern-detour', 'local-access']);
  for (const route of [directRoute, worksRoute]) {
    assert.deepEqual(route.geometry.coordinates[0], scenarioCase.origin.coordinates);
    assert.deepEqual(route.geometry.coordinates.at(-1), scenarioCase.shop.coordinates);
  }
  assert.ok(worksRoute.distanceMeters > directRoute.distanceMeters);
});

test('threshold changes the risk without inventing a new route or traffic estimate', () => {
  const baseline = assessScenario({ scenario: 'baseline' });
  const stricter = assessScenario({ scenario: 'works' });
  assert.ok(stricter.extraMeters !== null && stricter.extraMeters > scenarioCase.defaultMaxExtraMeters);
  const allowed = assessScenario({ scenario: 'works', maxExtraMeters: stricter.extraMeters });

  assert.equal(baseline.status, 'pass');
  assert.equal(baseline.extraMeters, 0);
  assert.equal(stricter.status, 'fail');
  assert.equal(allowed.status, 'pass');
  assert.equal(allowed.distanceMeters, stricter.distanceMeters);
  assert.equal(allowed.criteria.find(criterion => criterion.id === 'traffic')?.status, 'needs-check');
});

test('one-way and disconnected routes have no fabricated result', () => {
  assert.equal(findRoute(caseGraphs.works, caseRouteNodes.end, caseRouteNodes.start), null);
  const disconnected = caseGraphs.works.filter(edge => edge.id !== 'eastern-detour');
  assert.equal(findRoute(disconnected, caseRouteNodes.start, caseRouteNodes.end), null);
});

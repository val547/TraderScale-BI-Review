import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { snapshotView } from '../lib/bi-snapshot.ts';

const names = [
  'accounts', 'payouts', 'orders', 'profitability', 'affiliates', 'affiliatePnl',
  'customers', 'withdrawable', 'riskFindings'
];
const snapshot = {
  schemaVersion: 1,
  mode: 'production',
  asOf: '2026-11-19',
  currency: 'USD',
  quality: { partial: false, marker: 'same-object-contract' },
  data: Object.fromEntries([
    ...names.map((name, index) => [name, name === 'withdrawable'
      ? { accounts: [{ id: index }], run: { id: index } }
      : [{ id: index, marker: `${name}-row` }]]),
    ['marketing', { channels: [{ id: 'optional' }] }],
    ['rebuy', [{ id: 'optional' }]],
  ]),
};

const core = snapshotView(snapshot, 'core');
const assembled = {
  schemaVersion: core.schemaVersion,
  mode: core.mode,
  asOf: core.asOf,
  currency: core.currency,
  quality: core.quality,
  data: { marketing: null, rebuy: [] },
};
for (const name of names) {
  const part = snapshotView(snapshot, name);
  assembled.data[name] = part.data[name];
}

assert.deepEqual(assembled, core,
  'Parallel dataset responses must reconstruct the exact core snapshot contract before applySnapshot runs.');

const marketing = {
  provider: 'ThoughtMetric', model: 'linear', currency: 'USD', revenueBasis: 'Canonical matched revenue',
  coverageEnd: '2026-12-06',
  channels: [{ date: '2026-12-06', channel: 'Email', canonicalMatchedRevenue: 123.45, attributedOrders: 2, spend: 80 }],
  campaigns: [{ id: 'campaign' }], customerLtv: [{ customerId: 'private-id' }],
};
const ownerProjection = snapshotView({ ...snapshot, data: { ...snapshot.data, marketing } }, 'owner-channels');
assert.deepEqual(Object.keys(ownerProjection.data), ['ownerChannels']);
assert.deepEqual(ownerProjection.data.ownerChannels.channels,
  [{ date: '2026-12-06', channel: 'Email', canonicalMatchedRevenue: 123.45, attributedOrders: 2 }]);
assert.equal(ownerProjection.data.ownerChannels.model, 'linear');

const connector = readFileSync(new URL('../public/dashboard/production-connector.js', import.meta.url), 'utf8');
const fn = name => {
  const body = connector.match(new RegExp('^  function ' + name + '\\([^\\n]+\\{[\\s\\S]+?^  }', 'm'))?.[0];
  assert.ok(body, 'Missing connector function ' + name);
  return body;
};
const setup = new Function('fetch', 'window', 'payload',
  connector.match(/  var OPTIONAL_ENDPOINTS = \{[\s\S]+?\n  \};/)[0] + '\n' +
  'var state={mode:"production",snapshot:payload}, optionalLoaded={}, optionalRequests={}, optionalErrors={};\n' +
  'function installProductionSources(){window.BIThoughtMetricData=window.BIData.productionOwnerChannels;}\n' +
  'function notifyProductionReady(){window.renderCount++;}\n' +
  'function showOptionalLoader(){throw Error("Owner must not block the dashboard");}\n' +
  ['validSnapshot','optionalModuleForPage','loadOptionalModule','ensureOptionalPage'].map(fn).join('\n') +
  '\nreturn {ensureOptionalPage,loadOptionalModule};'
);
const root = { BIData: {}, renderCount: 0 }, requests = [];
const client = setup(async (url) => {
  requests.push(url);
  return { ok: true, json: async () => ownerProjection };
}, root, snapshot);
client.ensureOptionalPage('accounts');
assert.deepEqual(requests, []);
client.ensureOptionalPage('overview');
client.ensureOptionalPage('overview');
await client.loadOptionalModule('ownerChannels');
assert.deepEqual(requests, ['/api/bi/snapshot?view=owner-channels']);
assert.deepEqual(root.BIThoughtMetricData, ownerProjection.data.ownerChannels);
assert.equal(root.renderCount, 1);

console.log('partitioned snapshot parity and non-blocking Owner channel loading passed');

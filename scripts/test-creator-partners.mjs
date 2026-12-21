import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creatorFields, creatorOrderMatches, openCreatorRegistry } from '../lib/creator-partners.ts';
import { attachCreatorPartners, snapshotView } from '../lib/bi-snapshot.ts';

const ui = readFileSync(new URL('../public/dashboard/creator-partners.js', import.meta.url), 'utf8');
const parse = new Function(ui + '\nreturn parseCreatorImport;')();
const groups = new Function(ui.match(/const fieldGroups = \[[\s\S]*?\n  \];/)[0] + '\nreturn fieldGroups;')();
assert.equal(creatorFields.length, 63);
assert.deepEqual(groups.flatMap(([, fields]) => fields).sort(), [...creatorFields].sort());
assert.deepEqual(parse('\uFEFFAffiliate Name,post_title,post_excerpt\r\n"Name, Jr",code,"multi\nline"', creatorFields),
  [{ fields: { 'Affiliate Name': 'Name, Jr', post_title: 'code', post_excerpt: 'multi\nline' } }]);
assert.throws(() => parse('post_title,wrong\ncode,anything', creatorFields), /Unknown column/);
assert.throws(() => parse('post_title\n"code"x', creatorFields), /Invalid quotes/);

const folder = mkdtempSync(join(tmpdir(), 'creator-registry-'));
const filename = join(folder, 'registry.sqlite');
let db = openCreatorRegistry(filename);
const codes = parse('Affiliate Name,post_title,Telegram,Facebook,Whatsapp\nCreator A,CodeA,@a,https://www.facebook.com/creator-a,https://wa.me/15550100000', creatorFields);
const ids = new Set(['warehouse-b']);
try {
  assert.equal(db.change(0, { action: 'import', entries: codes, preview: true }, ids).summary.created, 1);
  assert.equal(db.read().partners.length, 0);
  db.change(0, { action: 'import', entries: codes }, ids);
  assert.throws(() => db.change(0, { action: 'import', entries: codes }, ids), /registry changed/);
  db.close();
  db = openCreatorRegistry(filename);
  db.change(1, { action: 'import', entries: [{ fields: { post_title: 'codea', Telegram: '' } }] }, ids);
  assert.equal(db.read().partners[0].fields.Telegram, '@a');
  assert.equal(db.read().partners[0].fields.Facebook, 'https://www.facebook.com/creator-a');
  assert.equal(db.read().partners[0].fields.WhatsApp, 'https://wa.me/15550100000');
  assert.throws(() => db.change(2, { action: 'import', entries: [
    { fields: { 'Affiliate Name': 'Creator B', post_title: 'CodeB' } },
    { fields: { 'Affiliate Name': 'Not A', post_title: 'CODEA' } },
  ] }, ids), /already belongs/);
  assert.equal(db.read().partners.length, 1, 'A rejected batch must leave every record unchanged.');
  db.change(2, { action: 'save', entry: { fields: { 'Affiliate Name': 'Creator B', post_title: 'CodeB' }, warehouseAffiliateId: 'warehouse-b' } }, ids);
  let [a, b] = db.read().partners;
  const order = (id, couponCodes) => ({
    id: 'store:' + id, date: '2026-12-14', purchasedAt: '2026-12-14T12:00:00Z', couponCodes,
    revenueEligible: true, netRevenue: 100, grossRevenue: 100, customerId: id, isNewCustomer: true,
    productName: 'Speedy', programme: 'Speedy', programmeFamily: 'Speedy', platform: 'MT5', accountSize: 5000, country: 'US',
  });
  const orders = [
    order('new', [' codeA ']), order('conflict', ['CodeA']), order('ambiguous', ['CodeA', 'CodeB']),
    order('existing', ['CodeB']), order('released', ['CodeA']),
  ];
  const revenue = (id, affiliateId, bucket) => ({
    componentType: 'revenue', storeId: 'store', orderId: id, affiliateId, affiliateName: affiliateId,
    allocationBucket: bucket, amount: 100, amountKnown: true, date: '2026-12-14',
  });
  const source = {
    schemaVersion: 1, mode: 'production', asOf: '2026-12-15',
    quality: { checkoutCouponsReady: true, affiliateSubmissionsReady: true, warnings: [] },
    data: { orders, payouts: [], affiliatePnl: [
      revenue('conflict', 'unrelated', 'attributed'), revenue('existing', 'warehouse-b', 'attributed'),
      revenue('released', '', 'without_affiliate'),
    ], affiliates: [
      { storeId: 'store', orderId: 'conflict', id: 'unrelated', name: 'Unrelated', status: 'attributed' },
      { storeId: 'store', orderId: 'existing', id: 'warehouse-b', name: 'Existing', status: 'attributed' },
    ] },
  };
  const snapshot = attachCreatorPartners(source, [a, b]);
  assert.equal(snapshot.quality.creatorAttribution.conflicts, 2);
  assert.equal(snapshot.data.affiliates.find((row) => row.orderId === 'new').id, a.id);
  assert.equal(snapshot.data.affiliates.find((row) => row.orderId === 'existing').id, 'warehouse-b');
  assert.equal(snapshot.data.affiliates.find((row) => row.orderId === 'conflict').id, 'unrelated');
  assert.ok(!snapshot.data.affiliates.some((row) => row.orderId === 'ambiguous'));
  assert.equal(snapshot.data.affiliatePnl.filter((row) => row.orderId === 'released' && row.componentType === 'revenue').length, 1);
  assert.deepEqual(snapshot.data.affiliatePnl.filter((row) => row.orderId === 'new' && row.amountKnown === false).map((row) => row.componentType), ['commission', 'payout']);
  assert.ok(!JSON.stringify(snapshotView(snapshot, 'affiliates')).includes('@a'), 'Admin-only profile fields must not leak into reporting payloads.');
  assert.equal(snapshotView(snapshot, 'affiliates').data.creatorPartners.length, 2);
  db.change(3, { action: 'archive', id: a.id }, ids);
  [a, b] = db.read().partners;
  const historic = { ...orders[0], purchasedAt: '2020-01-01T00:00:00Z' };
  const future = { ...orders[0], id: 'store:future', purchasedAt: '2090-01-01T00:00:00Z' };
  assert.deepEqual([...creatorOrderMatches([historic, future], [a, b], new Map()).matches.keys()], [historic.id]);
} finally {
  db.close();
  unlinkSync(filename);
  rmdirSync(folder);
}
console.log('Creator Partners fields, CSV, persistence, atomic import, archive and order reconciliation passed.');

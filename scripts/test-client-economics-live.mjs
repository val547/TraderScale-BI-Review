import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const snapshot = readFileSync(new URL('../lib/bi-snapshot.ts', import.meta.url), 'utf8');
const connector = readFileSync(new URL('../public/dashboard/production-connector.js', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../public/dashboard/index.html', import.meta.url), 'utf8');

assert.match(snapshot, /COALESCE\(cc\.commerce_customer_key, p\.customer_id\) AS commerce_customer_key/, 'Payouts must resolve to the canonical commerce customer key.');
assert.match(snapshot, /customerId: text\(row\.commerce_customer_key, text\(row\.customer_id\)\)/, 'Payout rows must expose that canonical key.');
assert.match(dashboard, /String\(row\.status\)\.toLowerCase\(\)==='approved'/, 'Client lifetime profit must use approved payouts.');
assert.match(connector, /row\.componentType === 'payout'/, 'Order economics must include released trader-payout components.');
assert.match(connector, /Number\(row\.netRevenue\).*pnl\.commission - pnl\.payout/, 'Contribution must deduct commissions and trader payouts once.');
assert.match(snapshot, /withdrawableReady: !withdrawableResult\.error,/, 'A missing run manifest must not hide valid account-level withdrawable results.');
assert.match(snapshot, /consistency_percentage/, 'Account analytics consistency must be available as a live fallback.');
assert.match(dashboard, /'profitable-risk':!!quality\.withdrawableReady\|\|!!quality\.riskFindingsReady&&!!quality\.tradesReady/, 'Profitable-risk coverage must accept live trade and detector evidence.');
assert.match(dashboard, /'payout-patterns':!!quality\.withdrawableReady\|\|Array\.isArray\(ctx\.data\.payouts\)/, 'Payout exposure must accept live approved-payout records.');

function loadModule(name, testWindow) {
  const marker = '<script data-source="' + name + '.js">';
  const start = dashboard.indexOf(marker);
  assert.notEqual(start, -1);
  new Function('window', dashboard.slice(start + marker.length, dashboard.indexOf('</script>', start)))(testWindow);
}

const testWindow = { BIProductionConnector: { inDateRange: () => true } };
loadModule('economics', testWindow);
loadModule('payout-consistency', testWindow);
loadModule('account-analytics', testWindow);

const ui = { money: value => '$' + value, number: String, escape: String };
const filters = { programme: 'all', size: 'all', country: 'all', channel: 'all' };
const accounts = [
  { id: 'A', programme: 'Speedy', accountSize: 50000 },
  { id: 'B', programme: 'Speedy', accountSize: 100000 },
  { id: 'C', programme: 'Two Step', accountSize: 50000 },
].map(account => ({ ...account, stage: 'Funded', status: 'Active' }));

const ledger = accounts.flatMap((account, index) => [
  ['revenue', 200 + index * 100], ['commission', 25], ['payout', 40],
].map(([componentType, amount]) => ({ ...account, storeId: 'store', orderId: account.id, date: '2026-11-18', componentType, amount })));
const economics = testWindow.BIEconomics;
const context = {
  ui, filters, local: {},
  data: { accounts, programmes: ['Speedy', 'Two Step'], productionQuality: { affiliatePnlReady: true }, affiliatePnl: ledger },
};
const originalTotals = economics.getProfitability(context).totals;
assert.equal(economics.getProfitability(context).rows.find(row => row.id === 'Speedy').sizes.length, 0);
economics.onAction('econ-toggle-programme', { dataset: { value: 'Speedy' } }, context);
const expandedEconomics = economics.getProfitability(context);
const speedy = expandedEconomics.rows.find(row => row.id === 'Speedy');
assert.deepEqual(speedy.sizes.map(row => [row.id, row.netSales, row.profit]), [['100000', 300, 235], ['50000', 200, 135]]);
assert.deepEqual(expandedEconomics.totals, originalTotals);
assert.equal(speedy.sizes.reduce((profit, row) => profit + row.profit, 0), speedy.profit);
economics.onAction('econ-sort', { dataset: { value: 'profit' } }, context);
assert.deepEqual(economics.getProfitability(context).rows.find(row => row.id === 'Speedy').sizes.map(row => row.id), ['50000', '100000']);
assert.equal(economics.onAction('econ-detail', { dataset: { kind: 'programme', id: 'Speedy' } }, { ...context, filters: { ...filters } }).rerender, true);

const analytics = testWindow.BIAccountAnalytics;
const accountContext = { ...context, local: {}, filters: { ...filters } };
const accountReport = analytics.getReport(accountContext);
assert.equal(accountReport.counts.live, 3);
assert.deepEqual(accountReport.breakdown.find(group => group.key === 'Speedy').sizes.map(group => [group.key, group.counts.live]), [[50000, 1], [100000, 1]]);
analytics.onAction('account-analytics-programme-toggle', { dataset: { value: 'Speedy' } }, accountContext);
assert.deepEqual(analytics.getReport(accountContext).state.expandedProgrammes, ['Speedy']);
analytics.onAction('account-analytics-scope', { dataset: { dimension: 'size', value: '50000', programme: 'Speedy' } }, accountContext);
const scopedAccounts = analytics.getReport(accountContext);
assert.deepEqual(scopedAccounts.rows.map(row => row.id), ['A']);
assert.equal(scopedAccounts.counts.live, 3, 'The account list scope must not change overview totals.');
assert.deepEqual(accountContext.filters, filters, 'The nested group opens a scoped list without replacing the main filters.');
analytics.onAction('account-analytics-clear', { dataset: {} }, accountContext);
assert.equal(analytics.getReport(accountContext).rows.length, 3);


const hierarchyContext={
  ...accountContext,local:{},
  data:{...accountContext.data,accounts:[
    {...accounts[0],programme:'Speedy · 50K · MT4',programmeFamily:'Speedy',platform:'MT4'},
    {...accounts[0],id:'A5',programme:'Speedy · 50K · MT5',programmeFamily:'Speedy',platform:'MT5'},
    {...accounts[1],programme:'Speedy · 100K · MT5'},
    {...accounts[2],programme:'Pro · 50K · MT5',programmeFamily:'Pro',platform:'MT5'},
    {...accounts[0],id:'A-unknown',programmeFamily:'Speedy',accountSize:null}
  ]}
};
const hierarchy=analytics.getReport(hierarchyContext);
assert.deepEqual(hierarchy.breakdown.map(group=>[group.key,group.counts.live]),[['Speedy',4],['Pro',1]]);
const sizes=hierarchy.breakdown[0].sizes;
assert.deepEqual(sizes.map(group=>group.key),[50000,100000,null]);
assert.deepEqual(sizes[0].platforms.map(group=>[group.key,group.counts.live]),[['MT4',1],['MT5',1]]);
assert.equal(sizes[1].platforms[0].key,'MT5');
assert.equal(sizes[2].platforms[0].key,'Platform not recorded');
analytics.onAction('account-analytics-scope',{dataset:{dimension:'programme',value:'Speedy'}},hierarchyContext);
assert.equal(analytics.getReport(hierarchyContext).rows.length,4);
analytics.onAction('account-analytics-scope',{dataset:{dimension:'platform',programme:'Speedy',size:'50000',value:'MT5'}},hierarchyContext);
assert.deepEqual(analytics.getReport(hierarchyContext).rows.map(row=>row.id),['A5']);
assert.deepEqual(analytics.exportRows(hierarchyContext).map(row=>row.AccountId),['A5']);
assert.deepEqual(hierarchyContext.filters,filters);


const funded = {
  ...accounts[0], initialBalance: 50000, drawdownEquity: 50000,
  realizedPnl: 1200, openPnl: 0, consistencyType: 'TopDayProfit',
  consistency: 20, consistencyLimit: 40, dailyHeadroom: 1000.01, maxHeadroom: 1300,
};
const ruleContext = {
  ...accountContext, local: {},
  data: { ...accountContext.data, accounts: [
    funded,
    { ...funded, id: 'B', consistencyLimit: 20, dailyHeadroom: 1000, maxHeadroom: null },
    { ...funded, id: 'C', consistencyLimit: 0, dailyHeadroom: null, maxHeadroom: null },
    { ...funded, id: 'D', consistency: null, dailyHeadroom: -0.01 },
    { ...funded, id: 'E', consistencyType: 'Unsupported', initialBalance: null },
    { ...funded, id: 'F', consistencyType: 'BestWorstDayProfit', consistency: 35, consistencyLimit: 40 },
  ] },
};
const ruleAnalytics = analytics.getReport(ruleContext);
const assessed = Object.fromEntries(ruleAnalytics.accounts.map(row => [row.id, row]));
assert.equal(ruleAnalytics.counts.consistency, 2);
assert.equal(assessed.B.consistency.passed, false, 'A score equal to the account threshold is outside the rule.');
assert.equal(assessed.C.consistency.assessed, false, 'Zero threshold is not replaced by the programme threshold.');
assert.equal(assessed.D.consistency.assessed, false, 'Missing score remains unassessed.');
assert.equal(assessed.E.consistency.assessed, false, 'Unrecognized rule type remains unassessed.');
assert.equal(assessed.A.near, false, 'A cent above 2% is outside the proximity threshold.');
assert.equal(assessed.B.near, true, 'The exact 2% threshold counts even if the other floor is missing.');
assert.equal(assessed.B.limitsComplete, false);
assert.equal(assessed.C.closest, null);
assert.equal(assessed.D.limitCrossed, true);
assert.equal(assessed.E.closest, null, 'A notional size cannot replace the opening balance.');
const consistencyReport = testWindow.BIPayoutConsistency.getReport(ruleContext);
assert.equal(consistencyReport.total, 3);
assert.equal(consistencyReport.within, 2);
assert.equal(testWindow.BIPayoutConsistency.accountSummary('B', ruleContext).limit, 20);
assert.match(snapshot, /consistencyType === "TopDayProfit" \? topDayScore\s*: consistencyType === "BestWorstDayProfit" \? bestWorstDayScore/);
assert.match(snapshot, /x\.current_equity AS drawdown_equity, x\.daily_loss_equity_level, x\.max_loss_equity_level/);


const growthContext = {
  ...accountContext, local: {},
  data: { ...accountContext.data, accounts: [
    { ...funded, id: 'green', growthPercentage: 1, realizedPnl: 100, openPnl: -200 },
    { ...funded, id: 'red', growthPercentage: -1, realizedPnl: 100, openPnl: 0 },
    { ...funded, id: 'missing-growth', growthPercentage: null },
    { ...funded, id: 'upgraded', status: 'Upgraded', stage: 'Passed', growthPercentage: 10 },
    { ...funded, id: 'passed', status: 'Passed', stage: 'Passed', growthPercentage: 10 },
  ] },
};
const growthReport = analytics.getReport(growthContext);
assert.equal(growthReport.counts.live, 3);
assert.equal(growthReport.counts.profit, 1);
assert.equal(growthReport.counts.profitUnknown, 1);
assert.equal(growthReport.counts.consistency, 1);
assert.equal(growthReport.accounts.find(row => row.id === 'green').inProfit, true);
assert.equal(growthReport.accounts.find(row => row.id === 'red').inProfit, false);
assert.match(snapshot, /a\.status, a\.is_upgraded,/);
assert.match(snapshot, /if \(source === "active"\) return "Active";/);
assert.match(snapshot, /if \(source === "upgraded" \|\| row\.is_upgraded === true/);
assert.match(snapshot, /SAFE_CAST\(REPLACE\(TRIM\(profit_percentage\), "%", ""\) AS FLOAT64\) AS growth_percentage/);

const activeFunded = [
  { id:'F1', login:'201', stage:'Funded', status:'Active', payoutAccrued:700, withdrawableCoverageKnown:true, awaitingPayment:200 },
  { id:'F2', login:'202', stage:'Funded', status:'Active', accountCurrency:'USD', initialBalance:100_000, balance:102_000, recordedEquity:101_000, rewardShare:0.8 },
  { id:'E1', login:'101', stage:'Evaluation', status:'Upgraded' },
  { id:'X1', login:'203', stage:'Funded', status:'Upgraded', payoutAccrued:99999, withdrawableCoverageKnown:true },
  { id:'U1', login:'204', stage:'Funded', status:'Active', accountCurrency:'USD', initialBalance:50_000, balance:60_000, rewardShare:0.8 },
];
const exposureContext={...context,local:{},data:{...context.data,demo:false,accounts:activeFunded,
  orders:[
    {id:'store:A',date:'2026-11-18',propAccountIds:['E1'],attemptEvidence:{start_login:'101',second_login:'201',funded_on:'2026-11-23'}},
    {id:'store:B',date:'2026-11-18',propAccountIds:['F1','F2','X1']},
    {id:'store:C',date:'2026-11-18',propAccountIds:['U1']},
  ],
}};
const profitWithExposure=economics.getProfitability(exposureContext);
assert.equal(profitWithExposure.totals.activeFunded,3,'Funded progression is linked, upgraded accounts are excluded and duplicate account links count once.');
assert.equal(profitWithExposure.totals.unpaidRewards,1500,'Released exposure and the evidenced estimate sum once each. An approved request is not added twice.');
assert.equal(profitWithExposure.totals.fundedWithExposure,2);
assert.equal(profitWithExposure.totals.estimatedExposureAccounts,1);
assert.equal(profitWithExposure.totals.approvedUnpaid,null);
assert.equal(profitWithExposure.rows.find(row=>row.id==='Two Step').unpaidRewards,null,'Missing equity must never be reported as a zero-dollar exposure.');
const bySize={...exposureContext,filters:{...filters,size:'100000'},local:{}};
assert.equal(economics.getProfitability(bySize).totals.activeFunded,2);
assert.equal(economics.getProfitability(bySize).totals.unpaidRewards,1500);
assert.equal(economics.getProfitability({...exposureContext,data:{...exposureContext.data,orders:[]}}).totals.activeFunded,null);

loadModule('risk-priority',testWindow);
loadModule('profitable-risk',testWindow);
const riskMapMarker = 'replaceArray(window.BIData.riskCases, (data.riskFindings || []).map(';
const riskMapStart = connector.indexOf(riskMapMarker) + riskMapMarker.length;
const riskMapEnd = connector.indexOf('    }));',riskMapStart)+5;
const asCases = connector.slice(riskMapStart,riskMapEnd);
const mapCase=Function('return '+asCases)();
const alert = mapCase({id:'breach1',rule:'grid',severity:'Breach',accountId:'a1',accountNr:'1001',customerId:'trader-a'});
const watch = mapCase({id:'watch1',rule:'grid',severity:'Watch',accountId:'b1',accountNr:'1002',customerId:'trader-b'});
assert.equal(alert.sourceSeverity,'Breach');
assert.equal(alert.severity,'High');
const riskContext={ui,filters,local:{},data:{demo:false,asOf:'2026-12-08',riskCases:[alert,watch],accounts:[
  {id:'a1',login:'1001',customerId:'trader-a',status:'Active',stage:'Funded',openPnl:20,realizedPnl:200},
  {id:'a2',login:'1003',customerId:'trader-a',status:'Active',stage:'Evaluation',openPnl:-10,realizedPnl:-50},
  {id:'b1',login:'1002',customerId:'trader-b',status:'Active',stage:'Funded',openPnl:125,realizedPnl:400},
]}};
const risk=testWindow.BIProfitableRisk.getReport(riskContext);
assert.deepEqual(risk.rows.map(row=>[row.id,row.profit]),[['trader-a',160]],'Confirmed live breaches qualify and losing active accounts reduce portfolio profit.');
riskContext.data.accounts[1].openPnl=null;
assert.equal(testWindow.BIProfitableRisk.getReport(riskContext).coverageExcluded,1,'A missing P&L component excludes an unverified portfolio.');

console.log('Live client economics, Active scope, Growth, consistency and drawdown checks passed.');

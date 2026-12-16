import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../public/dashboard/index.html", import.meta.url), "utf8");
const match = html.match(/<script data-source="affiliate-growth\.js">([\s\S]*?)<\/script>/);
assert.ok(match, "affiliate-growth.js inline module must exist");

const testWindow = {
  BIProductionConnector: {
    state: { mode: "production" },
    dateRange: () => ["2026-10-01", "2026-10-31"],
  },
  BIRiskRadarData: null,
};
const ownerModule = html.match(/<script data-source="owner-affiliates\.js">([\s\S]*?)<\/script>/);
assert.ok(ownerModule);
new Function("window", ownerModule[1])(testWindow);
new Function("window", match[1])(testWindow);

const affiliates = Array.from({ length: 79 }, (_, index) => ({
  id: `affiliate-${index + 1}`,
  name: `Affiliate ${index + 1}`,
  trafficType: "fast-track",
}));
const orders = affiliates.flatMap((affiliate, index) => [
  { id: `current-${index}`, date: "2026-10-10", status: "completed", grossSales: 100, discount: 0, netSales: 100,
    affiliateId: affiliate.id, affiliateTrafficType: "fast-track", customerId: `customer-${index}`, country: "US", programme: "Speedy", accountSize: 100000, channel: "Affiliate" },
  { id: `prior-${index}`, date: "2026-09-10", status: "completed", grossSales: 90, discount: 0, netSales: 90,
    affiliateId: affiliate.id, affiliateTrafficType: "fast-track", customerId: `customer-${index}`, country: "US", programme: "Speedy", accountSize: 100000, channel: "Affiliate" },
]);
const affiliatePnl = affiliates.flatMap((affiliate, index) => [
  ["2026-10-10", "revenue", 100, "current"], ["2026-10-10", "commission", 10, "current"], ["2026-10-20", "payout", 5, "current"],
  ["2026-09-10", "revenue", 90, "prior"], ["2026-09-10", "commission", 9, "prior"], ["2026-09-20", "payout", 4, "prior"],
].map(([date, componentType, amount, period]) => ({
  date, componentType, amount, amountKnown: true, allocationBucket: "attributed", affiliateId: affiliate.id,
  storeId: "store", orderId: `${period}-${index}`, customerId: `customer-${index}`, customerType: "new",
  country: "US", programme: "Speedy", accountSize: 100000,
})));

const context = {
  data: { affiliates, orders, affiliatePnl, accounts: [], asOf: "2026-10-31", productionQuality: { affiliatePnlReady: true } },
  filters: { programme: "all", size: "all", country: "all", channel: "all" },
  local: { affgrowthSignal: "all", affgrowthDimension: "partner", affgrowthMetric: "profit", affgrowthSort: "profit" },
};

const all = testWindow.BIAffiliateGrowth.getReport(context);
assert.equal(all.partners.length, 79, "all 79 partners must be built");
assert.equal(all.rows.length, 79, "All signals must retain all partners");
assert.equal(all.pageRows.length, 10, "the detailed table must be paginated");
assert.equal(all.chartRows.length, 10, "the P&L comparison must paginate partners by ten");
assert.equal(all.chartPageCount, 8, "79 partners must be available across eight P&L comparison pages");
assert.ok(all.partners.every((row) => row.current.commissions === 10), "every partner must have recognized commission");
assert.equal(all.totals.commissions, 790, "portfolio commission must reconcile across all partners");

context.local.affgrowthSignal = "scale";
const scaleOnly = testWindow.BIAffiliateGrowth.getReport(context);
assert.equal(scaleOnly.rows.length, 0, "the signal dropdown may filter the detailed table");
assert.equal(scaleOnly.chartRows.length, 10, "the signal dropdown must not filter the P&L comparison");

const report = testWindow.BIAffiliateGrowth;
context.local.affgrowthSignal = "all";
report.onAction("affgrowth-sort", { dataset: { value: "name" } }, context);
assert.equal(report.getReport(context).rows[0].name, "Affiliate 1");
report.onAction("affgrowth-sort", { dataset: { value: "name" } }, context);
assert.equal(report.getReport(context).rows[0].name, "Affiliate 9");

function filterColumn(key, value) {
  report.onChange({ getAttribute: () => "column-" + key, value }, context);
}
filterColumn("profitMin", "80");
filterColumn("marginMax", "84");
assert.equal(report.getReport(context).rows.length, 0, "margin and profit must filter independently");
filterColumn("marginMax", "85");
filterColumn("name", "Affiliate 79");
assert.deepEqual(report.exportRows(context).map(row => row.Group), ["Affiliate 79"], "CSV must follow the table filters");
assert.equal(report.getReport(context).chartRows.length, 10, "column filters must leave the comparison chart independent");
report.onAction("affgrowth-clear-columns", { dataset: {} }, context);
assert.equal(report.getReport(context).rows.length, 79);

const mixedPartner = {id:"mixed",name:"Mixed partner"};
const purchase = (id, date, type, country="US") => ({id:"store:"+id,date,affiliateId:mixedPartner.id,affiliateTrafficType:type,
  customerId:id,country,programme:"Speedy",accountSize:100000,channel:"Affiliate",grossSales:100,netSales:100,status:"completed"});
const mixedOrders = [purchase("coverage","2026-09-01","traditional"),purchase("prior-fast","2026-11-04","fast-track"),
  purchase("late-prior","2026-11-29","fast-track"),purchase("current-fast","2026-12-03","fast-track"),
  purchase("current-other","2026-12-03","traditional"),purchase("current-intl","2026-12-03","fast-track","GB")];
const mixedComponents = mixedOrders.map(o=>({...o,orderId:o.id.split(":")[1],storeId:"store",channel:undefined,
  componentType:"revenue",allocationBucket:"attributed",amount:100}));
const mixedContext = {data:{demo:false,asOf:"2026-12-08",orders:mixedOrders,affiliates:[mixedPartner],affiliatePnl:mixedComponents,
  productionQuality:{affiliatePnlReady:true}},local:{affgrowthType:"traditional"},
  filters:{country:"US",programme:"Speedy",size:"100000",channel:"Fast Track"},ui:{escape:String,number:String,money:v=>"$"+v,
  icon:()=>"",badge:()=>""}};
testWindow.BIProductionConnector.dateRange=()=>["2026-12-01","2026-12-08"];
const fast=report.getReport(mixedContext);
assert.deepEqual(fast.windows.prior,["2026-11-01","2026-11-08"]);
assert.equal(fast.totals.orders,1);
assert.equal(fast.previous.orders,1);
assert.equal(fast.chartRows[0].trafficLabel,"Fast Track");
assert.equal(fast.growth.series.reduce((n,d)=>n+d.current.netSales,0),100);
assert.deepEqual(report.exportRows(mixedContext).map(o=>[o.AffiliateType,o.PriorStart,o.PriorEnd]),[["Fast Track","2026-11-01","2026-11-08"]]);
report.onAction("affgrowth-type",{dataset:{value:"traditional"}},mixedContext);
assert.equal(mixedContext.filters.channel,"Affiliate");
assert.equal(report.getReport(mixedContext).chartRows[0].trafficLabel,"Organic");
assert.equal(report.getReport(mixedContext).totals.orders,1);
report.onAction("affgrowth-type",{dataset:{value:"all"}},mixedContext);
assert.equal(mixedContext.filters.channel,"all");
const allTraffic=report.getReport(mixedContext);
assert.deepEqual(allTraffic.chartRows.map(row=>[row.trafficLabel,row.current.netSales,row.previous.netSales]),[["Fast Track",100,100],["Organic",100,0]]);
assert.equal(allTraffic.chartTotal,1,"a mixed partner must count once for pagination");
assert.equal(allTraffic.totals.orders,2);
assert.equal(allTraffic.totals.netSales,200);
assert.ok(report.trafficFilter(mixedContext).includes('data-value="traditional" aria-pressed="false">Organic</button>'));
assert.ok(!report.render(mixedContext).includes('aria-label="Affiliate traffic type"'));
const topFilters=html.split(/\r?\n/).find(line=>line.includes("getElementById('filters-row').innerHTML="));
assert.ok(topFilters.includes("page==='affiliates'?window.BIAffiliateGrowth.trafficFilter(context())"));
mixedContext.local.affiliatesView='reports';
report.onAction('affgrowth-type',{dataset:{value:'traditional'}},mixedContext);
assert.equal(mixedContext.local.econAffType,'traditional');
assert.equal(mixedContext.local.econAffView,'codes');
report.onAction('affgrowth-type',{dataset:{value:'all'}},mixedContext);
testWindow.BIProductionConnector.dateRange=()=>["2026-11-01","2026-11-30"];
const fullMonth=report.getReport(mixedContext);
assert.deepEqual(fullMonth.windows.prior,["2026-10-01","2026-10-31"]);
assert.equal(fullMonth.growth.series.at(-1).priorDate,"2026-10-31");
assert.equal(fullMonth.growth.series.at(-1).current,null);
assert.match(report.growthDetail("netSales",mixedContext).html,/31 Oct/);
assert.match(report.render(mixedContext),/1–31 Oct 2026/);
testWindow.BIProductionConnector.state.dateAllTime=true;
assert.equal(report.exportRows(mixedContext)[0].PriorStart,null);

console.log("Affiliate chart, traffic scope, same calendar dates and export checks passed.");

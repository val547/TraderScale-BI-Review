import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const connector = readFileSync(new URL("../public/dashboard/production-connector.js", import.meta.url), "utf8");
const dashboard = readFileSync(new URL("../public/dashboard/index.html", import.meta.url), "utf8");

assert.match(connector, /var defaultRange = presetRange\('this-month'\)/,
  "the live reporting period must initialize to the current month");
assert.match(connector, /state\.dateAllTime = false/,
  "the live reporting period must not initialize to all time");
assert.match(connector, /preset\[0\] === activePreset/,
  "the current-month preset must be visibly selected");

assert.match(dashboard, /const defaults=\{dimension:'programme',search:'',sort:'amount',affiliate:'all',trafficType:'all',preset:'mtd'\}/,
  "Payouts must default to month to date");
assert.match(dashboard, /defaults=presetRange\(source\.asOf,'mtd'\)/,
  "Customer lifetime value must default to month to date");
assert.match(dashboard, /preset:valid\?\(l\.econMonthlyPreset\|\|'custom'\):'current-month'/,
  "monthly cohort reports must default to the current acquisition month");
assert.doesNotMatch(dashboard, /filters\.period='90d'/,
  "opening Account Analytics must not replace the current-month period");

const helpers = ["shiftDate", "startOfWeek", "startOfQuarter", "reportingToday", "presetRange"].map(name => {
  const match = connector.match(new RegExp("^  function " + name + "\\([\\s\\S]*?^  }", "m"));
  assert.ok(match, name);
  return match[0];
});
class Dec10 extends Date {
  constructor(...args) { super(...(args.length ? args : ["2026-12-10T09:00:00Z"])); }
}
const presetRange = new Function("Date", "state", "dateBounds", helpers.join("\n") + "\nreturn presetRange;")(
  Dec10, { snapshot: { asOf: "2026-12-09" } }, () => ({ min: "2025-01-01", max: "2026-12-09" }));
assert.deepEqual(presetRange("yesterday"), { start: "2026-12-09", end: "2026-12-09" });
assert.deepEqual(presetRange("today"), { start: "2026-12-10", end: "2026-12-10" });
assert.deepEqual(presetRange("this-month"), { start: "2026-12-01", end: "2026-12-10" });
assert.deepEqual(presetRange("all"), { min: "2025-01-01", max: "2026-12-09" });
console.log("Current month and calendar presets are independent of warehouse freshness.");

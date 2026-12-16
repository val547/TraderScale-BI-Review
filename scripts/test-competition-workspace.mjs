import assert from "node:assert/strict";
import { actions, effective, modules, openBIControl } from "../lib/bi-access.ts";
import { competitionProduct, competitionReport } from "../lib/competition-accounts.ts";

const store = openBIControl(":memory:", "admin@example.test", ["existing@example.test"]);
const admin = store.current(store.login("admin@example.test")).user;
assert.equal(store.current(store.login("existing@example.test")).permissions.m[3], 0);
const adminMutation = (input) => store.mutate(admin, { reason: "Test", version: store.read().version, ...input });
assert.throws(() => adminMutation({ action: "save-user", ...admin, active: false }), /last|at least one active administrator/i);
adminMutation({ action: "save-user", active: true, name: "Reviewer", email: "review@example.test", role: "Dealing Team" });
const pending = store.read().users.find(user => user.email === "review@example.test");
assert.equal(effective(store.read(), pending).m[3], 0);
const session = store.login(pending.email);
assert.equal(store.current(session).permissions.m[3], 2);
assert.equal(store.current(session).permissions.m[11], 0);
assert.equal(store.current(session).permissions.m[12], 0);
const overrides = { m: modules.map(() => null), a: actions.map(() => null) };
overrides.a[0] = false;
adminMutation({ action: "save-user", ...store.current(session).user, overrides });
assert.equal(store.current(session).permissions.a[0], false);
assert.throws(() => store.mutate(store.current(session).user, { action: "revoke", id: admin.id }), /administrator/i);
assert.throws(() => store.mutate(admin, { version: -1 }), /refresh/i);
adminMutation({ action: "revoke", id: pending.id });
assert.equal(store.current(session), null);
const suspendedSession = store.login(pending.email);
adminMutation({ action: "save-user", ...store.current(suspendedSession).user, active: false });
assert.equal(store.current(suspendedSession), null);
assert.equal(store.login(pending.email), null);
store.close();

const sample = (id, customerName, country, other = {}) => ({
  id, customerName, country, login: id, customerId: id, plan: competitionProduct, platform: "MT5", status: "Active",
  openedAt: "", breachedAt: "", ...other,
});
const rows = [sample("1", "José Smith", "Romania"), sample("2", "Smith JOSE", "Cuba"), sample("3", "Smith Jose", "Cuba", { plan: "Different Competition" }),
  sample("4", "", "Unknown"), sample("5", "José Smith", "Romania", { platform: "MT4" })];
const report = competitionReport(rows, [], [
  { id: "a", accountId: "1", durationMs: 119_999, netUsd: 20, closedAt: "2026-12-09" },
  { id: "a", accountId: "1", durationMs: 119_999, netUsd: 20, closedAt: "2026-12-09" },
  { id: "b", accountId: "2", durationMs: 120_000, netUsd: 20, closedAt: "2026-12-09" },
  { id: "c", accountId: "2", durationMs: 1000, netUsd: -5, closedAt: "2026-12-09" },
  { id: "d", accountId: "3", durationMs: 1000, netUsd: 99, closedAt: "2026-12-09" },
]);
assert.deepEqual(report.rows.map(row => row.key), ["1", "2", "4"]);
assert.deepEqual(report.flags.filter(flag => flag.key === "identity").map(flag => flag.account), ["1", "2"]);
assert.deepEqual(report.flags.filter(flag => flag.rule === "Blocked country").map(flag => flag.account), ["1"]);
assert.equal(report.flags.filter(flag => flag.key === "short-trade").length, 1);
assert.deepEqual(Object.values(report.profitCents), [2000]);
assert.equal(competitionReport(rows, [], null).shortTradeCoverage, false);
const scoped = competitionReport([{...rows[0], openedAt: "2026-12-01"}, {...rows[1], openedAt: "2026-11-30"}], [], null,
  {start: "2026-12-01", end: "2026-12-16"});
assert.deepEqual(scoped.rows.map(row => row.key), ["1"]);
assert.deepEqual(scoped.flags.filter(flag => flag.key === "identity").map(flag => flag.account), ["1"]);
console.log("Competition product isolation, score boundaries, permission overrides and session revocation passed.");
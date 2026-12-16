import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const modules = ["Owner overview", "Profitability", "Account Analytics", "Competition Accounts", "Payouts", "Affiliates",
  "Competitor analysis", "Reports", "Data health", "Settings", "Breaches", "Data warehouse", "User Management"];
export const actions: [string, number, number][] = [
  ["Review competition flags", 3, 2], ["Breach competition accounts", 3, 2], ["Deduct profits", 3, 2], ["Reverse enforcement", 3, 3],
  ["Change automation", 3, 3], ["Export competition data", 3, 1], ["View customer personal data", 2, 1], ["View trade history", 2, 1],
  ["Approve or reject payouts", 4, 2], ["Manage commissions", 5, 2], ["View financial details", 1, 1], ["Configure breach rules", 10, 3],
  ["Query warehouse", 11, 1], ["View affiliate commissions", 5, 1], ["View competition personal data", 3, 1], ["View competition trading evidence", 3, 1],
  ...[0, 1, 2, 4, 5, 6, 7, 8, 10, 11].map((index): [string, number, number] => [`Export ${modules[index]}`, index, 1]),
];
const make = (grants: Record<number, number> = {}, actionIds: number[] = []) => ({
  m: modules.map((_, index) => grants[index] || 0), a: actions.map((_, index) => actionIds.includes(index)),
});
const legacyGrants = make(Object.fromEntries([0, 1, 2, 4, 5, 6, 7, 8, 9, 10].map((key) => [key, 3])),
  [6, 7, 10, 13, ...actions.map((_, index) => index).filter((index) => index >= 16)]);
const defaults = {
  Administrator: { m: modules.map(() => 3), a: actions.map(() => true) },
  "Existing BI access": legacyGrants,
  "Dealing Team": make({ 2: 2, 3: 2, 8: 1 }, [0, 1, 2, 6, 7, 14, 15]),
  Finance: make({ 1: 1, 4: 2, 5: 2, 7: 1 }, [8, 9, 10, 13]),
  "Affiliate Manager": make({ 5: 2, 7: 1 }, [9, 13]),
  "Customer Support": make({ 2: 1, 3: 1, 4: 1 }, [6, 7]),
  Marketing: make({ 5: 1, 6: 1, 7: 1 }),
  "Read Only": make({ 3: 1 }),
};
type Grants = ReturnType<typeof make>;
type Overrides = { m: Array<number | null>; a: Array<boolean | null> };
export type BIUser = { id: string; name: string; email: string; role: string; active: boolean; pendingUntil?: number; overrides?: Overrides };
type Audit = { at: string; actor: string; action: string; subject: string; reason: string; before?: unknown; after?: unknown };
type State = { roles: Record<string, Grants>; users: BIUser[]; audit: Audit[]; version: number };
export class AccessError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const clean = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 320) : "";
function fail(message: string): never { throw new AccessError(400, message); }

export function effective(state: Pick<State, "roles">, user: BIUser) {
  const grants = Object.hasOwn(state.roles, user.role) ? state.roles[user.role] : make();
  if (!user.active || user.pendingUntil) return make();
  if (user.role === "Administrator") return defaults.Administrator;
  const m = modules.map((_, index) => index === 12 ? 0 : user.overrides?.m[index] ?? grants.m[index] ?? 0);
  const a = actions.map(([, index, min], action) => m[index] >= min && (user.overrides?.a[action] ?? grants.a[action] ?? false));
  return { m, a };
}
function matrix(input: unknown, inherited: true): Overrides;
function matrix(input: unknown, inherited: false): Grants;
function matrix(input: unknown, inherited: boolean) {
  if (!input || typeof input !== "object") fail("A permissions matrix is required.");
  const { m, a } = input as { m?: unknown[]; a?: unknown[] };
  if (!Array.isArray(m) || m.length !== modules.length || !Array.isArray(a) || a.length !== actions.length) fail("The permissions matrix is incomplete.");
  return {
    m: m.map((value, index) => {
      if (value === null && inherited) return null;
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 3 || (index === 12 && value > 0)) fail("Invalid module permission.");
      return value;
    }),
    a: a.map((value) => {
      if (value === null && inherited) return null;
      if (typeof value !== "boolean") fail("Invalid action permission.");
      return value;
    }),
  };
}

export function openBIControl(path: string, adminEmail: string, existingEmails: string[]) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS bi_access (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bi_sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS bi_sessions_user ON bi_sessions(user_id);
    CREATE TABLE IF NOT EXISTS competition_review (finding TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS competition_modes (rule TEXT PRIMARY KEY, mode TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS competition_audit (id INTEGER PRIMARY KEY, entry TEXT NOT NULL);`);
  const seed: State = {
    roles: defaults, audit: [], version: 0,
    users: [...new Set([adminEmail, ...existingEmails])].filter(Boolean).map((email) => ({
      id: randomBytes(12).toString("hex"), name: email, email, role: email === adminEmail ? "Administrator" : "Existing BI access", active: true,
    })),
  };
  db.prepare("INSERT OR IGNORE INTO bi_access VALUES(1, ?)").run(JSON.stringify(seed));
  function read(): State { return JSON.parse(String(db.prepare("SELECT state FROM bi_access WHERE id=1").get()?.state)); }
  function write(state: State) { db.prepare("UPDATE bi_access SET state=? WHERE id=1").run(JSON.stringify(state)); }
  function atomic<T>(work: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try { const result = work(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  function append(actor: BIUser, action: string, subject: string, reason: string, before?: unknown, after?: unknown): Audit {
    return { at: new Date().toISOString(), actor: actor.email, action, subject, reason, before, after };
  }
  function current(token: string) {
    if (!/^[0-9a-f]{64}$/.test(token)) return null;
    const session = db.prepare("SELECT user_id FROM bi_sessions WHERE hash=? AND expires>?").get(hash(token), Date.now());
    if (!session) return null;
    const state = read();
    const user = state.users.find((candidate) => candidate.id === session.user_id && candidate.active && !candidate.pendingUntil);
    return user ? { user, permissions: effective(state, user), legacy: user.role === "Existing BI access" && !user.overrides } : null;
  }
  function login(email: string) {
    return atomic(() => {
      const state = read();
      const user = state.users.find((candidate) => candidate.email === email && candidate.active);
      if (!user || (user.pendingUntil !== undefined && user.pendingUntil <= Date.now())) return null;
      if (user.pendingUntil) {
        delete user.pendingUntil;
        state.audit.unshift(append(user, "Accepted invitation", email, "Verified by existing Google login"));
        state.version++;
        write(state);
      }
      const token = randomBytes(32).toString("hex");
      db.prepare("DELETE FROM bi_sessions WHERE expires<=?").run(Date.now());
      db.prepare("INSERT INTO bi_sessions VALUES(?,?,?)").run(hash(token), user.id, Date.now() + 43_200_000);
      return token;
    });
  }
  function mutate(actor: BIUser, input: Record<string, unknown>) {
    return atomic(() => {
      const state = read();
      if (!state.users.some((user) => user.id === actor.id && user.active && user.role === "Administrator" && !user.pendingUntil)) {
        throw new AccessError(403, "Administrator access required.");
      }
      if (input.version !== state.version) throw new AccessError(409, "Access settings changed. Refresh and try again.");
      const reason = clean(input.reason);
      if (!reason) fail("Enter a reason for this change.");
      const id = clean(input.id);
      let entry: Audit;
      if (input.action === "save-role") {
        const name = clean(input.name);
        if (!name || name.length > 80 || /^(Administrator|Existing BI access)$/i.test(name) ||
          ["__proto__", "constructor", "prototype"].includes(name.toLowerCase())) fail("Choose a valid role name.");
        const existing = Object.keys(state.roles).find((key) => key.toLowerCase() === name.toLowerCase());
        if ((existing || "") !== clean(input.original)) fail("Choose a unique role name.");
        const before = existing ? state.roles[existing] : undefined;
        const updated = matrix(input.permissions, false);
        state.roles[existing || name] = updated;
        entry = append(actor, "Saved role", existing || name, reason, before, updated);
      } else {
        const targetIndex = state.users.findIndex((user) => user.id === id);
        const before = state.users[targetIndex];
        if (id && !before) throw new AccessError(404, "User not found.");
        if (input.action === "revoke" && before) {
          db.prepare("DELETE FROM bi_sessions WHERE user_id=?").run(before.id);
          entry = append(actor, "Revoked sessions", before.email, reason);
        } else if (input.action === "delete-user" && before) {
          if (!state.users.some(user => user.id !== id && user.active && !user.pendingUntil && user.role === "Administrator")) {
            fail("Keep at least one active administrator.");
          }
          state.users.splice(targetIndex, 1);
          db.prepare("DELETE FROM bi_sessions WHERE user_id=?").run(before.id);
          entry = append(actor, "Deleted user", before.email, reason, before);
        } else if (input.action === "save-user") {
          const email = clean(input.email).toLowerCase(), name = clean(input.name), role = clean(input.role);
          if (!name || !/^\S+@\S+\.\S+$/.test(email) || !Object.hasOwn(state.roles, role) || typeof input.active !== "boolean") fail("Enter a name, valid work email, role and status.");
          if (state.users.some((user) => user.id !== id && user.email === email)) fail("The email already exists.");
          if (before && email !== before.email) fail("Existing user email cannot be changed.");
          const user: BIUser = { ...before, id: id || randomBytes(12).toString("hex"), email, name, role, active: input.active,
            overrides: role === "Administrator" || input.overrides == null ? undefined : matrix(input.overrides, true) };
          if (!before || input.renewInvite === true && user.pendingUntil) user.pendingUntil = Date.now() + 7 * 86_400_000;
          if (targetIndex === -1) state.users.push(user); else state.users[targetIndex] = user;
          if (!state.users.some((candidate) => candidate.active && !candidate.pendingUntil && candidate.role === "Administrator")) fail("Keep at least one active administrator.");
          if (!user.active) db.prepare("DELETE FROM bi_sessions WHERE user_id=?").run(user.id);
          entry = append(actor, before ? "Saved user" : "Invited user", user.email, reason, before, user);
        } else return fail("Unknown access action.");
      }
      state.version++;
      state.audit.unshift(entry);
      write(state);
      return state;
    });
  }
  function competitionState() {
    return {
      reviews: Object.fromEntries(db.prepare("SELECT finding, state FROM competition_review").all().map((row) => [String(row.finding), (JSON.parse(String(row.state)) as Audit & { after: { value: string } })] as const)),
      modes: Object.fromEntries(db.prepare("SELECT rule, mode FROM competition_modes").all().map((row) => [row.rule, row.mode])),
      audit: db.prepare("SELECT entry FROM competition_audit ORDER BY id DESC LIMIT 200").all().map((row) => (JSON.parse(String(row.entry)) as Audit & { after: { value: string } })),
    };
  }
  function competitionChange(actor: BIUser, kind: "review" | "mode" | "export", key: string, value: string, reason: string, evidence?: unknown) {
    return atomic(() => {
      const entry = append(actor, kind, key, reason, undefined, { value, evidence });
      if (kind === "review") db.prepare("INSERT INTO competition_review VALUES(?,?) ON CONFLICT(finding) DO UPDATE SET state=excluded.state").run(key, JSON.stringify(entry));
      if (kind === "mode") db.prepare("INSERT INTO competition_modes VALUES(?,?) ON CONFLICT(rule) DO UPDATE SET mode=excluded.mode").run(key, value);
      db.prepare("INSERT INTO competition_audit(entry) VALUES(?)").run(JSON.stringify(entry));
      return competitionState();
    });
  }
  return { read, mutate, login, current, competitionState, competitionChange, close: () => db.close() };
}
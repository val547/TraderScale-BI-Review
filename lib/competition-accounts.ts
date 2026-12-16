import { createHash } from "node:crypto";

export const competitionProduct = "Traderscale - 100K Competition - MT5 - NEW";
const blockedCountries = new Set("Afghanistan|Algeria|Angola|Benin|Bhutan|Bolivia|Botswana|Burkina Faso|Burundi|Cambodia|Cameroon|Cape Verde|Central African Republic|Chad|Comoros|Congo (Democratic Republic)|Congo (Republic)|Côte d'Ivoire|Djibouti|El Salvador|Eritrea|Eswatini|Ethiopia|Gambia|Guinea|Guinea-Bissau|Haiti|Honduras|Iran|Iraq|Kyrgyz Republic|Laos|Lesotho|Liberia|Madagascar|Malawi|Mali|Mauritania|Micronesia|Mongolia|Morocco|Mozambique|Myanmar|Namibia|Nepal|Nicaragua|Niger|Papua New Guinea|Romania|Rwanda|São Tomé and Príncipe|Senegal|Sierra Leone|Solomon Islands|Somalia|South Sudan|Sri Lanka|Sudan|Syrian Arab Republic|Tajikistan|Tanzania|Timor-Leste|Togo|Tunisia|Uganda|Uzbekistan|Vanuatu|Vietnam|Yemen|Zambia|Zimbabwe".split("|").map(normalizeName));
const aliases: Record<string, string> = {
  "cabo verde": "cape verde", "dr congo": "congo democratic republic", "democratic republic of the congo": "congo democratic republic",
  "republic of the congo": "congo republic", "congo kinshasa": "congo democratic republic", "congo brazzaville": "congo republic",
  "ivory coast": "cote d ivoire", swaziland: "eswatini", kyrgyzstan: "kyrgyz republic", "lao pdr": "laos",
  burma: "myanmar", syria: "syrian arab republic", "east timor": "timor leste", "viet nam": "vietnam",
  "federated states of micronesia": "micronesia", "bolivia plurinational state of": "bolivia",
  "iran islamic republic of": "iran", "tanzania united republic of": "tanzania", "gambia the": "gambia",
};

const countryDisplay = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
const knownRegions = new Set<string>();
for (const first of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
  for (const second of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    const region = countryDisplay.of(first + second);
    if (region) knownRegions.add(normalizeName(region));
  }
}

function canonicalCountry(value: string) {
  const raw = normalizeName(value);
  const name = /^[a-z]{2}$/.test(raw) ? normalizeName(countryDisplay.of(raw.toUpperCase()) || "") : raw;
  return Object.hasOwn(aliases, name) ? aliases[name] : name;
}

export const competitionRules = [
  { key: "identity", label: "Duplicate registration" }, { key: "geography", label: "Restricted geography" },
  { key: "asset-risk", label: "Single asset risk >4%" }, { key: "short-trade", label: "Profits under 2 minutes" },
  { key: "hedge", label: "Hedge trading" }, { key: "expert", label: "Expert advisor usage" },
] as const;

export type CompetitionSource = {
  id: string; login: string; plan: string; platform: string; status: string;
  customerName: string; customerId: string; country: string; openedAt: string; breachedAt: string; observedAt?: string;
};
export type CompetitionFinding = {
  id: string; account: string; key: string; rule: string; evidence: string; action: string; observedAt?: string;
};
type RiskSource = { id: string; rule: string; accountId: string; accountNr: string; programme: string; customerId: string; evidence: string; findingAt: string };
type CompetitionTrade = { id: string; accountId: string; durationMs: number | null; netUsd: number | null; closedAt: string };

function normalizeName(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") || "";
}

// Use edit similarity for review candidates. Token order is ignored independently of spelling.
function similarity(left: string, right: string) {
  if (left === right) return 1;
  const maxLength = Math.max(left.length, right.length);
  const limit = Math.floor(maxLength * .12);
  if (Math.min(left.length, right.length) < 7 || Math.abs(left.length - right.length) > limit) return 0;
  const outside = limit + 1;
  let previous = new Int32Array(right.length + 1).fill(outside);
  let current = new Int32Array(right.length + 1);
  for (let j = 0; j <= Math.min(right.length, limit); j++) previous[j] = j;
  for (let i = 1; i <= left.length; i++) {
    const first = Math.max(1, i - limit), last = Math.min(right.length, i + limit);
    current[first - 1] = first === 1 ? i : outside;
    if (last < right.length) current[last + 1] = outside;
    let closest = current[first - 1];
    for (let j = first; j <= last; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(left[i - 1] !== right[j - 1]));
      closest = Math.min(closest, current[j]);
    }
    if (closest > limit) return 0;
    [previous, current] = [current, previous];
  }
  return 1 - previous[right.length] / maxLength;
}

export function isCompetitionProduct(plan: string, platform: string) {
  return plan.trim().toLowerCase() === competitionProduct.toLowerCase() && platform.trim().toUpperCase() === "MT5";
}

export function competitionReport(sources: CompetitionSource[], risk: RiskSource[], trades: CompetitionTrade[] | null, range?: { start: string; end: string }) {
  const competition = sources.filter((row) => isCompetitionProduct(row.plan, row.platform));
  const accounts = range ? competition.filter(row => row.openedAt >= range.start && row.openedAt <= range.end) : competition;
  const selected = new Set(accounts.map(row => row.id));
  const findings: CompetitionFinding[] = [];
  const flag = (account: string, key: string, rule: string, evidence: string, reference: string, observedAt?: string) => {
    const id = createHash("sha256").update(JSON.stringify([competitionProduct, account, key, reference])).digest("hex");
    findings.push({ id, account, key, rule, evidence, action: "Review", observedAt });
  };
  const accountById = new Map(accounts.map((row) => [row.id, row]));
  const named = competition.flatMap((row) => {
    const name = normalizeName(row.customerName);
    return !name || name === "unknown customer" ? [] : [{ row, name, sorted: name.split(" ").sort().join(" ") }];
  });
  for (const account of accounts) {
    const country = canonicalCountry(account.country);
    if (blockedCountries.has(country)) flag(account.id, "geography", "Blocked country", `Registered country: ${account.country}. Verify country before enforcement.`, country);
    else if (!country || !knownRegions.has(country) || ["unknown", "unknown region", "congo"].includes(country)) flag(account.id, "geography", "Country unresolved", "The warehouse country is missing or ambiguous.", country);
  }
  for (let i = 0; i < named.length; i++) {
    const left = named[i];
    if (!selected.has(left.row.id)) continue;
    for (let j = 0; j < named.length; j++) {
      const right = named[j];
      const rightSelected = selected.has(right.row.id);
      if (i === j || (j < i && rightSelected)) continue;
      const score = Math.max(similarity(left.name, right.name), similarity(left.sorted, right.sorted));
      if (score < .88) continue;
      const rule = score === 1 ? "Exact name" : "Similar name";
      flag(left.row.id, "identity", rule, `Account ${right.row.login || right.row.id} · ${Math.round(score * 100)}% similarity`, right.row.id);
      if (rightSelected) flag(right.row.id, "identity", rule, `Account ${left.row.login || left.row.id} · ${Math.round(score * 100)}% similarity`, left.row.id);
    }
  }
  for (const finding of risk) {
    if (finding.rule !== "expert_advisor" && finding.rule !== "hedge_trading") continue;
    const account = accountById.get(finding.accountId);
    if (!account || finding.customerId !== account.customerId) continue;
    const expert = finding.rule === "expert_advisor";
    flag(account.id, expert ? "expert" : "hedge", expert ? "Expert advisor" : "Hedge trading",
      `Published Breaches signal: ${finding.evidence}`, finding.id, finding.findingAt);
  }
  const profitByFinding = new Map<string, number>();
  for (const trade of trades || []) {
    if (!accountById.has(trade.accountId) || !trade.id || trade.durationMs === null || trade.durationMs < 0 ||
      trade.durationMs >= 120_000 || trade.netUsd === null || trade.netUsd <= 0) continue;
    flag(trade.accountId, "short-trade", "Under 2 minutes", `Deal ${trade.id} · ${trade.durationMs / 1000}s · USD ${trade.netUsd.toFixed(2)} net realised profit`, trade.id, trade.closedAt);
    profitByFinding.set(findings[findings.length - 1].id, Math.round(trade.netUsd * 100));
  }
  return {
    rows: accounts.map((row) => ({ Account: row.login || row.id, key: row.id, Competition: competitionProduct, Name: row.customerName,
      Country: row.country, Status: row.status.toUpperCase(), openedAt: row.openedAt, breachedAt: row.breachedAt })),
    flags: Array.from(new Map(findings.map((finding) => [finding.id, finding])).values()),
    profitCents: Object.fromEntries(profitByFinding),
    shortTradeCoverage: trades !== null,
    sourceWatermark: competition.map((row) => row.observedAt || "").filter(Boolean).sort().at(-1) || null,
  };
}
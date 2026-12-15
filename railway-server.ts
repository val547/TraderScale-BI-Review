import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { brotliCompressSync, constants as zlibConstants, createGzip, gzipSync } from "node:zlib";
import { affiliateSnapshotDiagnostics, attachCreatorPartners, buildSnapshot, snapshotView } from "./lib/bi-snapshot.ts";
import { CreatorInputError, creatorFields, openCreatorRegistry, type CreatorPartner } from "./lib/creator-partners.ts";

const port = Number(process.env.PORT || 3000);
const serviceAccountJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON || "";
const accessEmail = (process.env.BI_ACCESS_EMAIL || "").trim().toLowerCase();
const accessPassword = process.env.BI_ACCESS_PASSWORD || "";
const googleClientId = process.env.GOOGLE_OAUTH_CLIENT_ID || "";
const googleClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET || "";
const appBaseUrl = (process.env.APP_BASE_URL || "").replace(/\/$/, "");
const telegramBotToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const telegramChatId = (process.env.TELEGRAM_CHAT_ID || "").trim();
const feedbackProjectName = (process.env.FEEDBACK_PROJECT_NAME || "TraderScale BI Review").trim();
const releaseId = process.env.RAILWAY_GIT_COMMIT_SHA || "local";
const allowedGoogleEmails = (process.env.BI_ALLOWED_GOOGLE_EMAILS || "")
  .split(",")
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);
const googleOAuthConfigured = Boolean(googleClientId && googleClientSecret && appBaseUrl);
const dashboardRoot = fileURLToPath(new URL("./public/dashboard/", import.meta.url));
const sessionValue = createHash("sha256").update(`traderscale-bi:${accessEmail}:${accessPassword}`).digest("hex");
const cookieName = "traderscale_bi_session";
const oauthStateCookie = "traderscale_google_oauth_state";
const creatorAdminCookie = "traderscale_creator_admin";
const creatorAdminEmails = new Set([accessEmail, ...(process.env.BI_CREATOR_ADMIN_EMAILS || "").split(",").map((email) => email.trim().toLowerCase())].filter(Boolean));
const creatorDbPath = process.env.BI_CREATOR_PARTNERS_DB_PATH ||
  (process.env.RAILWAY_VOLUME_MOUNT_PATH ? join(process.env.RAILWAY_VOLUME_MOUNT_PATH, "creator-partners.sqlite") : "");
let creatorRegistry: ReturnType<typeof openCreatorRegistry> | undefined;
let lastCreatorPartners: CreatorPartner[] = [];
let warehouseSnapshot: Awaited<ReturnType<typeof buildSnapshot>> | undefined;
const snapshotStaleMs = 7 * 24 * 60 * 60_000;
const kyivClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Kyiv",
  year: "numeric", month: "2-digit", day: "2-digit",
  hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});

function kyivLocalMinute(timestamp: number) {
  const parts = Object.fromEntries(kyivClock.formatToParts(timestamp).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

function nextSnapshotRefreshAt(timestamp: number) {
  const local = new Date(kyivLocalMinute(timestamp));
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 5, 45);
  const target = local.getTime() < today ? today : today + 24 * 60 * 60_000;
  // At the scheduled hour Kyiv has already switched to the day's UTC offset.
  return target - (kyivLocalMinute(target) - target);
}

type SnapshotCache = {
  refreshAt: number;
  staleUntil: number;
  generatedAt: number;
  value: unknown;
  gzip: Buffer;
  etag: string;
  brotli: Buffer;
  variants: Map<string, { value: unknown; gzip: Buffer; brotli: Buffer; etag: string }>;
};
let snapshotCache: SnapshotCache | null = null;
let snapshotRefresh: Promise<SnapshotCache> | null = null;
let snapshotWarmupError = "";
let lastClientPerformance: Record<string, number | string> | null = null;
let lastClientRenders: Array<Record<string, number | string | boolean>> = [];
const snapshotWarmupStartedAt = Date.now();

if (!serviceAccountJson) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is required.");
if (!/^\S+@\S+\.\S+$/.test(accessEmail)) throw new Error("BI_ACCESS_EMAIL must be a valid email address.");
if (accessPassword.length < 16) throw new Error("BI_ACCESS_PASSWORD must contain at least 16 characters.");
if ((googleClientId || googleClientSecret || appBaseUrl) && !googleOAuthConfigured) {
  throw new Error("GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and APP_BASE_URL must be configured together.");
}

const mimeTypes: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function securityHeaders() {
  return {
    "content-security-policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
  };
}

function send(response: ServerResponse, status: number, body: string, contentType = "text/plain; charset=utf-8") {
  response.writeHead(status, { ...securityHeaders(), "content-type": contentType, "cache-control": "no-store" });
  response.end(body);
}

function publishSnapshot(raw: Awaited<ReturnType<typeof buildSnapshot>>, generatedAt: number, refreshAt: number) {
    const value = attachCreatorPartners(raw, lastCreatorPartners);
    const content = JSON.stringify(value);
    const gzip = gzipSync(content, { level: 6 });
    const brotli = brotliCompressSync(content, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 },
    });
    const variants = new Map<string, { value: unknown; gzip: Buffer; brotli: Buffer; etag: string }>();
    for (const view of [
      "core", "marketing", "owner-channels", "rebuy", "accounts", "payouts", "orders", "profitability",
      "affiliates", "affiliatePnl", "customers", "withdrawable", "riskFindings",
    ]) {
      const variantValue = snapshotView(value, view);
      const serialized = JSON.stringify(variantValue);
      const variantGzip = gzipSync(serialized, { level: 6 });
      const variantBrotli = brotliCompressSync(serialized, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 },
      });
      variants.set(view, {
        value: variantValue,
        gzip: variantGzip,
        brotli: variantBrotli,
        etag: `"${createHash("sha256").update(variantGzip).digest("base64url")}"`,
      });
    }
    const cache = {
      refreshAt,
      staleUntil: generatedAt + snapshotStaleMs,
      generatedAt,
      value,
      gzip,
      brotli,
      etag: `"${createHash("sha256").update(gzip).digest("base64url")}"`,
      variants,
    } satisfies SnapshotCache;
    snapshotCache = cache;
    return cache;
}

function refreshSnapshot() {
  if (snapshotRefresh) return snapshotRefresh;
  const startedAt = Date.now();
  snapshotRefresh = (async () => {
    const raw = await buildSnapshot(serviceAccountJson);
    const generatedAt = Date.now();
    if (creatorDbPath) {
      try {
        creatorRegistry ??= openCreatorRegistry(creatorDbPath);
        lastCreatorPartners = creatorRegistry.read().partners;
      } catch (error) {
        console.error("Creator Partners registry unavailable", error instanceof Error ? error.message : "Unknown error");
      }
    }
    const cache = publishSnapshot(raw, generatedAt, nextSnapshotRefreshAt(startedAt));
    warehouseSnapshot = raw;
    return cache;
  })().finally(() => {
    snapshotRefresh = null;
  });
  return snapshotRefresh;
}

async function currentSnapshot() {
  const now = Date.now();
  if (snapshotCache && snapshotCache.staleUntil > now) return snapshotCache;
  return refreshSnapshot();
}

function refreshSnapshotOnSchedule() {
  void refreshSnapshot().then((cache) => {
    snapshotWarmupError = "";
    setTimeout(refreshSnapshotOnSchedule, Math.max(0, cache.refreshAt - Date.now()));
  }).catch((error) => {
    snapshotWarmupError = error instanceof Error ? error.message : "Unknown error";
    console.error("Scheduled BI snapshot refresh failed", snapshotWarmupError);
    setTimeout(refreshSnapshotOnSchedule, snapshotCache ? 5 * 60_000 : 15_000);
  });
}

function sendSnapshot(request: IncomingMessage, response: ServerResponse, cache: SnapshotCache, view: string | null = null) {
  var value = cache.value;
  var gzip = cache.gzip;
  var brotli = cache.brotli;
  var etag = cache.etag;
  if (view && view !== "full") {
    var variant = cache.variants.get(view);
    if (!variant) {
      value = snapshotView(cache.value, view);
      gzip = gzipSync(JSON.stringify(value), { level: 6 });
      brotli = brotliCompressSync(JSON.stringify(value), {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 },
      });
      etag = `"${createHash("sha256").update(gzip).digest("base64url")}"`;
      variant = { value, gzip, brotli, etag };
      cache.variants.set(view, variant);
    }
    value = variant.value;
    gzip = variant.gzip;
    brotli = variant.brotli;
    etag = variant.etag;
  }
  const commonHeaders = {
    ...securityHeaders(),
    "content-type": "application/json; charset=utf-8",
    // Revalidate the cached browser copy against the scheduled warehouse snapshot.
    "cache-control": "private, no-cache",
    etag,
    vary: "accept-encoding",
    "x-snapshot-age": String(Math.max(0, Math.floor((Date.now() - cache.generatedAt) / 1000))),
  };
  if (request.headers["if-none-match"] === etag) {
    response.writeHead(304, commonHeaders);
    response.end();
    return;
  }
  const acceptedEncoding = String(request.headers["accept-encoding"] || "");
  if (acceptedEncoding.includes("br")) {
    response.writeHead(200, {
      ...commonHeaders,
      "content-encoding": "br",
      "content-length": String(brotli.byteLength),
    });
    response.end(brotli);
    return;
  }
  if (acceptedEncoding.includes("gzip")) {
    response.writeHead(200, {
      ...commonHeaders,
      "content-encoding": "gzip",
      "content-length": String(gzip.byteLength),
    });
    response.end(gzip);
    return;
  }
  const body = JSON.stringify(value);
  response.writeHead(200, { ...commonHeaders, "content-length": String(Buffer.byteLength(body)) });
  response.end(body);
}

function cookies(request: IncomingMessage) {
  return Object.fromEntries((request.headers.cookie || "").split(";").map((item) => {
    const [key, ...rest] = item.trim().split("=");
    return [key, decodeURIComponent(rest.join("="))];
  }).filter(([key]) => key));
}

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function authenticated(request: IncomingMessage) {
  return safeEqual(cookies(request)[cookieName] || "", sessionValue);
}

function signCreatorAdmin(expires: string, identity: string) {
  return createHmac("sha256", accessPassword).update("creator-admin:" + expires + ":" + identity).digest("hex");
}

function creatorAdminHeader(email: string) {
  const expires = String(Date.now() + 43_200_000);
  const identity = Buffer.from(email).toString("base64url");
  const token = creatorAdminEmails.has(email) ? expires + "." + identity + "." + signCreatorAdmin(expires, identity) : "";
  return `${creatorAdminCookie}=${token}; Path=/api/creator-partners; HttpOnly; Secure; SameSite=Strict; Max-Age=${token ? 43200 : 0}`;
}

function creatorAdmin(request: IncomingMessage) {
  const [expires, identity, signature] = (cookies(request)[creatorAdminCookie] || "").split(".");
  return /^\d{13}$/.test(expires || "") && Number(expires) > Date.now() && !!identity &&
    creatorAdminEmails.has(Buffer.from(identity, "base64url").toString()) &&
    safeEqual(signature || "", signCreatorAdmin(expires, identity));
}

function googleEmailAllowed(email: string) {
  if (safeEqual(email, accessEmail)) return true;
  return allowedGoogleEmails.some((allowed) => safeEqual(email, allowed));
}

function loginPage(message = "") {
  const note = message ? `<p class="error">${message}</p>` : "";
  const googleButton = googleOAuthConfigured
    ? '<a class="google" href="/auth/google"><span>G</span> Continue with Google</a><div class="divider"><span>or</span></div>'
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TraderScale BI</title><style>body{margin:0;background:#f4f7fa;color:#1c2a38;font:14px Inter,Arial,sans-serif;display:grid;place-items:center;min-height:100vh}.card{width:min(360px,calc(100vw - 40px));background:#fff;border:1px solid #dfe7ee;border-radius:12px;padding:30px;box-shadow:0 18px 50px #28435d14}h1{font-size:22px;margin:0 0 8px}p{color:#6b7c8c;line-height:1.5}.error{color:#b42318}label{display:block;font-size:12px;font-weight:600;margin:18px 0 7px}input{box-sizing:border-box;width:100%;height:42px;border:1px solid #cbd6df;border-radius:7px;padding:0 12px}button,.google{box-sizing:border-box;width:100%;height:42px;margin-top:18px;border:0;border-radius:7px;background:#162f46;color:#fff;font-weight:600;cursor:pointer;display:flex;align-items:center;justify-content:center;text-decoration:none}.google{background:#fff;color:#334155;border:1px solid #cbd6df}.google span{font-size:18px;color:#4285f4;margin-right:10px}.divider{display:flex;align-items:center;gap:10px;color:#94a3b8;font-size:11px;margin:18px 0 0}.divider:before,.divider:after{content:"";height:1px;background:#e2e8f0;flex:1}</style></head><body><form class="card" method="post" action="/login"><h1>TraderScale BI</h1><p>Sign in with your authorised TraderScale work email.</p>${note}${googleButton}<label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required autofocus><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required><button type="submit">Sign in</button></form></body></html>`;
}

function googleRedirectUri() {
  return `${appBaseUrl}/auth/google/callback`;
}

async function googleIdentity(code: string) {
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: googleClientId,
      client_secret: googleClientSecret,
      redirect_uri: googleRedirectUri(),
      grant_type: "authorization_code",
    }),
  });
  const tokens = await tokenResponse.json() as { id_token?: string; error_description?: string };
  if (!tokenResponse.ok || !tokens.id_token) throw new Error(tokens.error_description || "Google token exchange failed.");
  const identityResponse = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokens.id_token)}`);
  const identity = await identityResponse.json() as { aud?: string; email?: string; email_verified?: string };
  if (!identityResponse.ok || identity.aud !== googleClientId || identity.email_verified !== "true") {
    throw new Error("Google identity verification failed.");
  }
  return (identity.email || "").trim().toLowerCase();
}

async function readBody(request: IncomingMessage, maxBytes = 4096) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBytes) throw new Error("Request body too large.");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

function feedbackText(value: unknown, maxLength: number) {
  return String(value == null ? "" : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, maxLength);
}

async function sendTelegramFeedback(input: Record<string, unknown>) {
  if (!telegramBotToken || !telegramChatId) throw new Error("Feedback delivery is not configured yet.");
  const screenshot = feedbackText(input.screenshot, 8_500_000);
  const imageMatch = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(screenshot);
  if (!imageMatch) throw new Error("A valid screenshot is required.");
  const image = Buffer.from(imageMatch[2], "base64");
  if (!image.length || image.byteLength > 6_000_000) throw new Error("The screenshot is too large.");

  const reportId = `TS-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`;
  const reviewer = feedbackText(input.reviewer, 100) || "Not specified";
  const priority = feedbackText(input.priority, 40) || "Suggestion";
  const category = feedbackText(input.category, 60) || "Other";
  const pageTitle = feedbackText(input.pageTitle, 180) || "Unknown page";
  const pageUrl = feedbackText(input.pageUrl, 800) || "Not available";
  const feedback = feedbackText(input.feedback, 8_750_000);
  const recordedAt = feedbackText(input.recordedAt, 60) || new Date().toISOString();
  const browser = feedbackText(input.browser, 300) || "Not available";
  const viewport = feedbackText(input.viewport, 80) || "Not available";
  if (!feedback) throw new Error("Feedback text is required.");

  const message = [
    `New feedback · ${reportId}`,
    `Project: ${feedbackProjectName}`,
    `Page: ${pageTitle}`,
    `URL: ${pageUrl}`,
    `From: ${reviewer}`,
    `Priority: ${priority}`,
    `Category: ${category}`,
    `Time: ${recordedAt}`,
    `Viewport: ${viewport}`,
    `Browser: ${browser}`,
    "",
    feedback,
  ].join("\n");

  const form = new FormData();
  form.set("chat_id", telegramChatId);
  const png = imageMatch[1] === "png";
  const photo = new Blob([image], { type: png ? "image/png" : "image/jpeg" });
  const filename = `feedback-${reportId}.${png ? "png" : "jpg"}`;
  const method = message.length <= 1024 ? "sendPhoto" : "sendMediaGroup";
  if (method === "sendPhoto") {
    form.set("caption", message);
    form.set("photo", photo, filename);
  } else {
    form.set("screenshot", photo, filename);
    form.set("notes", new Blob([message], { type: "text/plain;charset=utf-8" }), `feedback-${reportId}.txt`);
    form.set("media", JSON.stringify([
      { type: "document", media: "attach://screenshot", caption: `New feedback · ${reportId}` },
      { type: "document", media: "attach://notes" },
    ]));
  }
  try {
    const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/${method}`, {
      method: "POST", body: form, signal: AbortSignal.timeout(15_000),
    });
    const result = await response.json() as { ok?: boolean };
    if (!response.ok || !result.ok) throw new Error();
  } catch {
    throw new Error("Telegram could not receive the feedback. Your notes are still saved. Please try again.");
  }
  return reportId;
}

function staticPath(pathname: string) {
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/dashboard\/?/, "").replace(/^\//, "");
  const safe = normalize(requested).replace(/^(\.\.(\/|\\|$))+/, "");
  const full = join(dashboardRoot, safe);
  return full.startsWith(dashboardRoot) ? full : "";
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

  if (url.pathname === "/health") {
    const ready = Boolean(snapshotCache);
    send(response, ready ? 200 : 503, JSON.stringify({
      ok: ready,
      status: ready ? "ready" : "warming",
      warmupSeconds: Math.max(0, Math.floor((Date.now() - snapshotWarmupStartedAt) / 1000)),
      retrying: Boolean(snapshotWarmupError),
      release: releaseId,
      coreBytes: snapshotCache?.variants.get("core")?.gzip.byteLength ?? 0,
      coreBrotliBytes: snapshotCache?.variants.get("core")?.brotli.byteLength ?? 0,
      fullBytes: snapshotCache?.gzip.byteLength ?? 0,
      datasetBytes: Object.fromEntries([
        "accounts", "payouts", "orders", "profitability", "affiliates", "affiliatePnl",
        "customers", "marketing", "withdrawable", "riskFindings", "rebuy",
      ].map((view) => [view, snapshotCache?.variants.get(view)?.gzip.byteLength ?? 0])),
      clientPerformance: lastClientPerformance,
      clientRenders: lastClientRenders,
    }), "application/json; charset=utf-8");
    return;
  }

  if (url.pathname === "/login" && request.method === "GET") {
    send(response, 200, loginPage(), "text/html; charset=utf-8");
    return;
  }

  if (url.pathname === "/auth/google" && request.method === "GET" && googleOAuthConfigured) {
    const state = randomBytes(24).toString("hex");
    const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authorize.search = new URLSearchParams({
      client_id: googleClientId,
      redirect_uri: googleRedirectUri(),
      response_type: "code",
      scope: "openid email profile",
      state,
      hl: "en",
      prompt: "select_account",
    }).toString();
    response.writeHead(303, {
      ...securityHeaders(),
      location: authorize.toString(),
      "set-cookie": `${oauthStateCookie}=${state}; Path=/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    });
    response.end();
    return;
  }

  if (url.pathname === "/auth/google/callback" && request.method === "GET" && googleOAuthConfigured) {
    const expectedState = cookies(request)[oauthStateCookie] || "";
    const returnedState = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";
    try {
      if (!expectedState || !safeEqual(expectedState, returnedState) || !code) throw new Error("Invalid Google OAuth callback.");
      const email = await googleIdentity(code);
      if (!googleEmailAllowed(email)) {
        send(response, 403, loginPage("This work email is not on the access list."), "text/html; charset=utf-8");
        return;
      }
      response.writeHead(303, {
        ...securityHeaders(),
        location: "/",
        "set-cookie": [
          `${cookieName}=${sessionValue}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200`,
          creatorAdminHeader(email),
          `${oauthStateCookie}=; Path=/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
        ],
      });
      response.end();
    } catch (error) {
      console.error("Google login failed", error instanceof Error ? error.message : "Unknown error");
      send(response, 401, loginPage("Google sign-in failed. Please try again."), "text/html; charset=utf-8");
    }
    return;
  }

  if (url.pathname === "/login" && request.method === "POST") {
    const form = new URLSearchParams(await readBody(request));
    const email = (form.get("email") || "").trim().toLowerCase();
    if (!safeEqual(email, accessEmail) || !safeEqual(form.get("password") || "", accessPassword)) {
      send(response, 401, loginPage("Incorrect email or password."), "text/html; charset=utf-8");
      return;
    }
    response.writeHead(303, {
      ...securityHeaders(),
      location: "/",
      "set-cookie": [`${cookieName}=${sessionValue}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200`, creatorAdminHeader(email)],
    });
    response.end();
    return;
  }

  if (!authenticated(request)) {
    if (url.pathname.startsWith("/api/")) {
      send(response, 401, JSON.stringify({ error: "Authentication required." }), "application/json; charset=utf-8");
    } else {
      response.writeHead(303, { ...securityHeaders(), location: "/login" });
      response.end();
    }
    return;
  }

  if (url.pathname === "/api/creator-partners") {
    const json = (status: number, data: unknown) => send(response, status, JSON.stringify(data), "application/json; charset=utf-8");
    if (!creatorAdmin(request)) {
      json(403, { error: "Sign in with an authorized BI administrator account to manage Creator Partners." });
      return;
    }
    if (!creatorDbPath) {
      json(503, { error: "Creator Partners requires persistent storage on Railway." });
      return;
    }
    try {
      creatorRegistry ??= openCreatorRegistry(creatorDbPath);
      const warehouseAffiliates = new Map<string, string>();
      for (const row of warehouseSnapshot?.data.affiliatePnl || []) {
        if (row.allocationBucket === "attributed" && row.affiliateId) warehouseAffiliates.set(row.affiliateId, row.affiliateName || row.affiliateId);
      }
      if (request.method === "GET") {
        const quality = (snapshotCache?.value as ReturnType<typeof attachCreatorPartners> | undefined)?.quality;
        json(200, { ...creatorRegistry.read(), fields: creatorFields,
          attribution: quality && "creatorAttribution" in quality ? quality.creatorAttribution : null,
          warehouseAffiliates: Array.from(warehouseAffiliates, ([id, name]) => ({ id, name })) });
      } else if (request.method === "POST") {
        const origin = appBaseUrl ? new URL(appBaseUrl).origin : "https://" + url.host;
        if (request.headers.origin !== origin || !request.headers["content-type"]?.startsWith("application/json")) {
          json(403, { error: "Same-origin JSON is required." });
          return;
        }
        const input = JSON.parse(await readBody(request, 8 * 1024 * 1024));
        const result = creatorRegistry.change(input?.version, input?.change, new Set(warehouseAffiliates.keys()));
        const preview = input.change.action === "import" && input.change.preview === true;
        if (!preview) lastCreatorPartners = creatorRegistry.read().partners;
        if (!preview && warehouseSnapshot && snapshotCache) {
          try {
            publishSnapshot(warehouseSnapshot, snapshotCache.generatedAt, snapshotCache.refreshAt);
          } catch (error) {
            console.error("Creator Partners snapshot update failed", error instanceof Error ? error.message : "Unknown error");
            json(200, { ...result, reportingPending: true });
            return;
          }
        }
        json(200, result);
      } else {
        json(405, { error: "Unsupported method." });
      }
    } catch (error) {
      if (error instanceof CreatorInputError || error instanceof SyntaxError || (error instanceof Error && error.message === "Request body too large.")) {
        json(error instanceof CreatorInputError ? error.status : 400, { error: error.message });
      } else {
        console.error("Creator Partners request failed", error instanceof Error ? error.message : "Unknown error");
        json(503, { error: "The Creator Partners registry is temporarily unavailable." });
      }
    }
    return;
  }

  if (url.pathname === "/api/performance" && request.method === "POST") {
    try {
      const input = JSON.parse(await readBody(request)) as Record<string, unknown>;
      const boundedMetric = (value: unknown) => Math.max(0, Math.min(1_800_000, Number(value) || 0));
      const metric = (key: string) => boundedMetric(input[key]);
      if (input.kind === "render") {
        const allowedPages = new Set(["overview", "revenue", "accounts", "pipeline", "affiliates", "competitors", "reports", "marketing", "rebuy", "journey", "profitable-risk", "risk-radar"]);
        const page = allowedPages.has(String(input.page)) ? String(input.page) : "other";
        const rawBreakdown = input.breakdown && typeof input.breakdown === "object" ? input.breakdown as Record<string, unknown> : {};
        const breakdown = Object.fromEntries(Object.entries(rawBreakdown).slice(0, 20).map(([key, value]) => [key.slice(0, 40), boundedMetric(value)]));
        lastClientRenders.push({ release: releaseId, recordedAt: new Date().toISOString(), page,
          cached: input.cached === true, totalMs: metric("totalMs"), computeMs: metric("computeMs"),
          domMs: metric("domMs"), presentationMs: metric("presentationMs"), breakdown: JSON.stringify(breakdown) });
        if (lastClientRenders.length > 20) lastClientRenders = lastClientRenders.slice(-20);
      } else {
        lastClientPerformance = {
          release: releaseId,
          recordedAt: new Date().toISOString(),
          transport: input.transport === "partitioned" ? "partitioned" : "fallback",
          bootToSnapshotMs: metric("bootToSnapshotMs"),
          applyMs: metric("applyMs"),
          firstRenderMs: metric("firstRenderMs"),
          totalMs: metric("totalMs"),
        };
      }
      send(response, 204, "");
    } catch {
      send(response, 400, JSON.stringify({ error: "Invalid performance sample." }), "application/json; charset=utf-8");
    }
    return;
  }

  if (url.pathname === "/api/feedback" && request.method === "POST") {
    try {
      if (!request.headers["content-type"]?.startsWith("application/json")) throw new Error("Expected JSON feedback.");
      const input = JSON.parse(await readBody(request, 8_750_000)) as Record<string, unknown>;
      const reportId = await sendTelegramFeedback(input);
      send(response, 200, JSON.stringify({ ok: true, reportId }), "application/json; charset=utf-8");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unable to send feedback.";
      console.error("Feedback delivery failed", detail);
      send(response, detail === "Feedback delivery is not configured yet." ? 503 : 400,
        JSON.stringify({ error: detail }), "application/json; charset=utf-8");
    }
    return;
  }

  if (url.pathname === "/api/bi/snapshot" && request.method === "GET") {
    try {
      const cache = await currentSnapshot();
      if (url.searchParams.get("view") === "meta") {
        const value = cache.value as { schemaVersion?: number; mode?: string; asOf?: string; currency?: string; quality?: unknown };
        send(response, 200, JSON.stringify({
          schemaVersion: value.schemaVersion,
          mode: value.mode,
          asOf: value.asOf,
          currency: value.currency,
          quality: value.quality,
          revision: cache.etag,
          generatedAt: new Date(cache.generatedAt).toISOString(),
          refreshCadence: "daily",
        }), "application/json; charset=utf-8");
      } else if (url.searchParams.get("view") === "affiliate-diagnostics") {
        send(response, 200, JSON.stringify(affiliateSnapshotDiagnostics(cache.value)), "application/json; charset=utf-8");
      } else {
        sendSnapshot(request, response, cache, url.searchParams.get("view"));
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown error";
      console.error("BI snapshot failed", detail);
      send(response, 503, JSON.stringify({ error: "Production data is temporarily unavailable.", detail }), "application/json; charset=utf-8");
    }
    return;
  }

  const file = staticPath(url.pathname);
  if (!file || !existsSync(file) || !statSync(file).isFile()) {
    send(response, 404, "Not found");
    return;
  }
  const extension = extname(file).toLowerCase();
  const compressible = new Set([".css", ".html", ".js", ".json", ".svg"]).has(extension);
  const useGzip = compressible && String(request.headers["accept-encoding"] || "").includes("gzip");
  response.writeHead(200, {
    ...securityHeaders(),
    "content-type": mimeTypes[extension] || "application/octet-stream",
    "cache-control": file.endsWith("index.html") || file.endsWith("production-connector.js")
      ? "no-store"
      : "private, max-age=300",
    ...(useGzip ? { "content-encoding": "gzip", vary: "accept-encoding" } : {}),
  });
  if (useGzip) {
    try {
      await pipeline(createReadStream(file), createGzip({ level: 6 }), response);
    } catch (error) {
      if (!response.destroyed) response.destroy(error instanceof Error ? error : undefined);
    }
  } else {
    createReadStream(file).pipe(response);
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`TraderScale BI listening on port ${port}`);
  refreshSnapshotOnSchedule();
});

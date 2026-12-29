// One Cloudflare Worker: sign-in (OAuth 2.1), the MCP server at /mcp and the approvals page.
import { env as settings, waitUntil } from "cloudflare:workers";
import { OAuthProvider, AuthorizationError, CimdFetchError } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { PEOPLE, rightsOf } from "./rights.js";
import { listRequests, decide, writeLog } from "./changes.js";
import { buildServer } from "./tools.js";
import { message, home, allowPage, approvalsPage } from "./pages.js";

const BASE = settings.BASE_URL, WEEK = 7 * 86400;
// Referrer-Policy: with "no-referrer" browsers send forms with an empty Origin, and the check on the approvals page would refuse them.
const SAFE = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" };
const html = (body, status = 200, headers = {}) => new Response(body, { status, headers: { ...SAFE, ...headers } });

// ---------- Limits for the public demo. The free plan of Cloudflare allows 1,000 writes a day into the sign-in store. ----------
const count = async (env, what) => (await env.DB.prepare("INSERT INTO counters (day, what, n) VALUES (?, ?, 1) ON CONFLICT (day, what) DO UPDATE SET n = n + 1 RETURNING n").bind(new Date().toISOString().slice(0, 10), what).first()).n;
const PER_DAY = { register: 200, open: 250, allow: 110, visit: 2000 };
const full = () => html(message("Too many visitors today", "This free demo has reached its limit. Please come back tomorrow."), 429);
async function tooMany(request, env, what) {
  if (env.LIMIT && !(await env.LIMIT.limit({ key: `${what}:${request.headers.get("CF-Connecting-IP")}` })).success) return true;
  return (await count(env, what)) > Number(env[`MAX_${what.toUpperCase()}`] || PER_DAY[what]);
}

// ---------- Browser session: which copy of the demo, and which person ----------
const COOKIE = "__Host-ostlebridge";
const random = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, "-").replace(/\//g, "_");
const hash = async (text) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function readSession(request, env) {
  const key = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|; )${COOKIE}=([\\w-]{32})(?:;|$)`))?.[1];
  const row = key && (await env.DB.prepare("SELECT * FROM sessions WHERE id = ? AND created > ?").bind(await hash(key), Date.now() - WEEK * 1000).first());
  return row && { ...row, key, token: await hash(`form:${key}`) };
}
async function newSession(env) {
  if ((await count(env, "visitors")) === 1) waitUntil(cleanUp(env));
  const key = random(), row = { id: await hash(key), workspace: random(), person: "marta" };
  await env.DB.prepare("INSERT INTO sessions (id, workspace, person, created) VALUES (?, ?, ?, ?)").bind(row.id, row.workspace, row.person, Date.now()).run();
  return { ...row, key, token: await hash(`form:${key}`), cookie: `${COOKIE}=${key}; Path=/; Max-Age=${WEEK}; HttpOnly; Secure; SameSite=Lax` };
}
const setPerson = (env, session, person) => env.DB.prepare("UPDATE sessions SET person = ? WHERE id = ?").bind(person, session.id).run();

// ---------- Allow an app ----------
async function authorize(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  if (request.method === "GET") {
    const wish = await oauth.parseAuthRequest(request), details = await oauth.describeConsent(wish);
    if (await tooMany(request, env, "open")) return full(); // the next line writes into the sign-in store
    const session = await readSession(request, env), consent = await oauth.beginConsent(wish);
    for (const [k, v] of Object.entries(SAFE)) consent.headers.set(k, v);
    // Without form-action: Allow sends the browser on to the app, and that rule would block it.
    consent.headers.set("Content-Security-Policy", SAFE["Content-Security-Policy"].replace(" form-action 'self';", ""));
    return new Response(allowPage(details, consent.handle, session?.person), { headers: consent.headers });
  }
  if (request.method !== "POST") return html(message("Not possible", "This address only shows a page."), 405);
  const form = await request.formData(), handle = String(form.get("handle"));
  if (form.get("decision") !== "allow") return new Response(null, { status: 302, headers: (await oauth.denyConsent(request, handle)).headers });
  const person = Object.hasOwn(PEOPLE, String(form.get("person"))) && PEOPLE[form.get("person")];
  if (!person) return html(message("Who are you?", "Please go back and choose one of the three people."), 400);
  if (await tooMany(request, env, "allow")) return full();
  const approved = await oauth.approveConsent(request, handle, { scope: ["read", "offline_access", ...(form.getAll("scope").includes("changes") ? ["changes"] : [])] });
  const session = (await readSession(request, env)) || (await newSession(env));
  await setPerson(env, session, person.id);
  const client = await oauth.lookupClient(approved.request.clientId), app = (client?.clientName || "Unknown app").slice(0, 60);
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request, userId: `${session.workspace}.${person.id}`, metadata: { app }, scope: approved.request.scope,
    props: { workspace: session.workspace, person: person.id, app },
  });
  if (session.cookie) approved.headers.append("Set-Cookie", session.cookie);
  approved.headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}

// ---------- Approvals, connected apps and log ----------
async function approvals(request, env) {
  const oauth = env.OAUTH_PROVIDER;
  let session = await readSession(request, env), notice;
  if (request.method === "POST") {
    const form = await request.formData();
    if (!session || request.headers.get("Origin") !== new URL(request.url).origin || form.get("token") !== session.token) return html(message("Please load the page again", "This form is too old or came from somewhere else. Nothing was changed."), 403);
    const me = PEOPLE[session.person], action = form.get("action");
    if (action === "person" && Object.hasOwn(PEOPLE, String(form.get("person")))) { await setPerson(env, session, form.get("person")); session.person = form.get("person"); }
    if (action === "approve" || action === "decline") {
      const id = Number(form.get("id")), done = await decide(env, session.workspace, me, id, action === "approve");
      await writeLog(env, session.workspace, me, "Approvals page", `${action} request ${id}`, done.problem ? "refused" : "ok");
      notice = done.problem ? { bad: true, text: done.problem } : { text: `Request ${id} is ${done.status}.` };
    }
    if (action === "disconnect") {
      if (!rightsOf(me).approves || !Object.hasOwn(PEOPLE, String(form.get("person")))) notice = { bad: true, text: `${me.name} may not do this.` };
      else { await oauth.revokeGrant(String(form.get("grant")), `${session.workspace}.${form.get("person")}`); await writeLog(env, session.workspace, me, "Approvals page", `take away access of ${form.get("person")}`, "ok"); notice = { text: "This app no longer has access." }; }
    }
  } else if (request.method !== "GET") return html(message("Not possible", "This address only shows a page."), 405);
  if (!session && (await tooMany(request, env, "visit"))) return full();
  session ||= await newSession(env);
  const me = PEOPLE[session.person], boss = rightsOf(me).approves;
  const [requests, log, ...grants] = await Promise.all([
    listRequests(env, session.workspace, me),
    boss ? env.DB.prepare("SELECT * FROM log WHERE workspace = ? ORDER BY id DESC LIMIT 30").bind(session.workspace).all().then((r) => r.results) : [],
    ...(boss ? Object.keys(PEOPLE).map((person) => oauth.listUserGrants(`${session.workspace}.${person}`).then((l) => l.items.map((g) => ({ id: g.id, person, app: g.metadata?.app || g.clientId, changes: g.scope.includes("changes") })))) : []),
  ]);
  return html(approvalsPage({ me, requests, log, apps: grants.flat(), token: session.token, notice }), 200, session.cookie ? { "Set-Cookie": session.cookie } : {});
}

const pages = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === "/") return html(home(BASE));
      if (pathname === "/authorize") return await authorize(request, env);
      if (pathname === "/approvals") return await approvals(request, env);
      return html(message("Not found", "There is no such page."), 404);
    } catch (error) {
      if (error instanceof AuthorizationError && error.redirectTo) return Response.redirect(error.redirectTo, 302);
      if (error instanceof AuthorizationError) return html(message("This did not work", error.description), 400);
      if (error instanceof CimdFetchError) return html(message("This did not work", "This app could not be checked."), 400);
      throw error;
    }
  },
};

// ---------- MCP ----------
const mcp = {
  async fetch(request, env, ctx) {
    const { workspace, app } = ctx.props, person = PEOPLE[ctx.props.person];
    const build = () => buildServer({ env, workspace, person, app, mayAsk: ctx.auth.scope.includes("changes"), approvalsUrl: `${BASE}/approvals` });
    return createMcpHandler(build, { route: "/mcp", allowedOriginHostnames: [new URL(BASE).hostname, "claude.ai", "chatgpt.com"] })(request, env, ctx);
  },
};

const provider = new OAuthProvider({
  apiRoute: "/mcp", apiHandler: mcp, defaultHandler: pages,
  authorizeEndpoint: "/authorize", tokenEndpoint: "/oauth/token", clientRegistrationEndpoint: "/oauth/register",
  scopesSupported: ["read", "changes", "offline_access"], requiredScopes: ["read"],
  resourceMetadata: { resource: `${BASE}/mcp`, authorization_servers: [BASE], resource_name: "Ostlebridge Supply (demo)" },
  clientIdMetadataDocumentEnabled: true, accessTokenTTL: 3600, refreshTokenTTL: WEEK, clientRegistrationTTL: 30 * 86400,
});

/** Deletes what is older than a week. */
async function cleanUp(env) {
  const old = Date.now() - WEEK * 1000;
  await env.DB.batch([...["sessions", "requests", "log"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE created < ?`).bind(old)), env.DB.prepare("DELETE FROM counters WHERE day < ?").bind(new Date(old).toISOString().slice(0, 10))]);
  await provider.purgeExpiredData(env);
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "POST" && new URL(request.url).pathname === "/oauth/register" && (await tooMany(request, env, "register")))
      return Response.json({ error: "temporarily_unavailable", error_description: "This demo has reached its limit. Please try again later." }, { status: 429 });
    return provider.fetch(request, env, ctx);
  },
  scheduled: (event, env) => cleanUp(env),
};

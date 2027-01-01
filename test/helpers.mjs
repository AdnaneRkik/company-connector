// Starts the real Worker on this computer with an empty database, and signs people in like Claude or ChatGPT would.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";

export const PORT = Number(process.env.TEST_PORT || 8799), BASE = process.env.TEST_BASE || `http://localhost:${PORT}`, CALLBACK = "https://app.example/callback", TODAY = "2027-03-10";

export async function startServer(today = TODAY) {
  const dir = mkdtempSync(join(tmpdir(), "connector-")), env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
  const wrangler = "node_modules/wrangler/bin/wrangler.js";
  execFileSync(process.execPath, [wrangler, "d1", "migrations", "apply", "company-connector", "--local", "--persist-to", dir], { env, stdio: "ignore" });
  const child = spawn(process.execPath, [wrangler, "dev", "--port", PORT, "--persist-to", dir, "--test-scheduled", "--var", `BASE_URL:${BASE}`, "--var", "MAX_REGISTER:60", "--var", `SAMPLE_TODAY:${today}`], { env, stdio: "ignore", detached: true });
  const stop = () => { try { process.kill(-child.pid); } catch {} rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); };
  for (let i = 0; i < 120; i++) {
    if (await fetch(BASE).then((r) => r.ok, () => false)) return stop;
    await new Promise((r) => setTimeout(r, 250));
  }
  stop();
  throw new Error("The server did not start.");
}

// A browser as small as possible: keeps cookies and never follows redirects.
export class Browser {
  cookies = new Map();
  async go(url, options = {}) {
    const r = await fetch(new URL(url, BASE), { redirect: "manual", ...options, headers: { Origin: BASE, ...options.headers, Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); /max-age=0/i.test(c) ? this.cookies.delete(k) : this.cookies.set(k, v); }
    return { status: r.status, headers: r.headers, location: r.headers.get("location"), text: await r.text() };
  }
  form(url, fields, headers) { return this.go(url, { method: "POST", body: new URLSearchParams(fields), headers }); }
  async approvals(fields, headers) {
    const token = (await this.go("/approvals")).text.match(/name="token" value="([^"]+)"/)[1];
    return this.form("/approvals", { token, ...fields }, headers);
  }
}

export const register = (extra = {}) => fetch(`${BASE}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "Test app", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...extra }) }).then((r) => r.json());
export const token = (fields) => fetch(`${BASE}/oauth/token`, { method: "POST", body: new URLSearchParams(fields) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));

export function wish(client, extra = {}) {
  const verifier = randomBytes(32).toString("base64url");
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: CALLBACK, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", scope: "read", state: "s1", resource: `${BASE}/mcp`, ...extra });
  for (const [k, v] of Object.entries(extra)) if (v === null) q.delete(k);
  return { verifier, url: `/authorize?${q}` };
}

export async function signIn(browser, person, { changes = true, client } = {}) {
  client ||= await register();
  const w = wish(client), shown = await browser.go(w.url), handle = shown.text.match(/name="handle" value="([^"]+)"/)[1];
  const back = await browser.form(w.url, { handle, person, decision: "allow", ...(changes && { scope: "changes" }) });
  const code = new URL(back.location).searchParams.get("code");
  const exchange = { grant_type: "authorization_code", client_id: client.client_id, redirect_uri: CALLBACK, code, code_verifier: w.verifier, resource: `${BASE}/mcp` };
  return { client, shown, back, exchange, ...(await token(exchange)) };
}

export const rpc = (key, method, params = {}, headers = {}) => fetch(`${BASE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(key && { Authorization: `Bearer ${key}` }), ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
export const LEFT_OUT = /\nLeft out, because .* may not see it: .*$/;
export async function call(key, name, args = {}) {
  const r = await rpc(key, "tools/call", { name, arguments: args }), text = await r.text();
  if (!r.ok) return { status: r.status, text };
  const m = JSON.parse(text.startsWith("{") ? text : text.match(/^data: (.*)$/m)[1]);
  return m.error ? { refused: true, text: m.error.message } : { refused: !!m.result.isError, text: m.result.content[0].text };
}

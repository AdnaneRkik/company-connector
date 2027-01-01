// The whole way: sign-in, tools, approvals, and what an attacker might try. Runs against the real Worker on this computer.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { startServer, Browser, BASE, CALLBACK, register, token, wish, signIn, rpc, call, LEFT_OUT } from "./helpers.mjs";

let stop, team, key = {};
const connect = async (accessKey) => { const c = new Client({ name: "test", version: "1" }); await c.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${accessKey}` } } })); return c; };
before(async () => { stop = await startServer(); team = new Browser(); for (const p of ["nadia", "ivo", "marta"]) key[p] = (await signIn(team, p)).access_token; });
after(() => stop?.());

// ---------- Sign-in ----------
test("without a key there is no access, only the way to the sign-in", async () => {
  const r = await rpc(null, "tools/list");
  assert.equal(r.status, 401);
  assert.match(r.headers.get("www-authenticate"), /resource_metadata="[^"]+oauth-protected-resource\/mcp"/);
  assert.equal((await rpc("made:up:key", "tools/list")).status, 401);
});
test("the page before the access names the app, the target and the permissions, and cannot be framed", async () => {
  const { shown } = await signIn(new Browser(), "ivo");
  for (const t of ["Test app", "app.example", "Nadia Sorrel", "purchase costs, profit, other regions"]) assert.ok(shown.text.includes(t), t);
  assert.match(shown.headers.get("content-security-policy"), /frame-ancestors 'none'/);
});
test("an app cannot put code into the page through its name", async () => {
  const client = await register({ client_name: '<img src=x onerror=alert(1)>"' }), { text } = await new Browser().go(wish(client).url);
  assert.ok(!text.includes("<img"));
});
test("access is refused without PKCE, with a wrong return address or an unknown app", async () => {
  const client = await register(), b = new Browser();
  for (const extra of [{ code_challenge: null, code_challenge_method: null }, { redirect_uri: "https://evil.example/callback" }, { client_id: "nobody" }]) {
    const r = await b.go(wish(client, extra).url);
    assert.ok(!r.text.includes('name="handle"'), JSON.stringify(extra));
    assert.ok(!r.location?.includes("evil.example") && !r.location?.includes("code="), JSON.stringify(extra));
  }
});
test("a form from another browser cannot give access", async () => {
  const w = wish(await register()), shown = await new Browser().go(w.url), handle = shown.text.match(/name="handle" value="([^"]+)"/)[1];
  const r = await new Browser().form(w.url, { handle, person: "marta", decision: "allow", scope: "changes" });
  assert.ok(!r.location?.includes("code="));
});
test("saying no gives no code", async () => {
  const b = new Browser(), w = wish(await register()), shown = await b.go(w.url), handle = shown.text.match(/name="handle" value="([^"]+)"/)[1];
  const r = await b.form(w.url, { handle, decision: "deny" });
  assert.match(r.location, /error=access_denied/);
});
test("a person who does not exist is refused", async () => {
  const b = new Browser(), w = wish(await register()), shown = await b.go(w.url), handle = shown.text.match(/name="handle" value="([^"]+)"/)[1];
  for (const person of ["constructor", "__proto__", "boss", ""]) assert.equal((await b.form(w.url, { handle, person, decision: "allow" })).status, 400);
});
test("a code works once, only with its secret and only for this address", async () => {
  const b = new Browser(), ok = await signIn(b, "ivo");
  assert.ok(ok.access_token && ok.refresh_token);
  assert.equal((await token(ok.exchange)).status, 400);
  const client = await register(), w = wish(client), shown = await b.go(w.url), handle = shown.text.match(/name="handle" value="([^"]+)"/)[1];
  const code = new URL((await b.form(w.url, { handle, person: "ivo", decision: "allow" })).location).searchParams.get("code");
  const base = { grant_type: "authorization_code", client_id: client.client_id, redirect_uri: CALLBACK, code };
  assert.equal((await token({ ...base, code_verifier: "x".repeat(43) })).status, 400);
  assert.equal((await token({ ...base, code_verifier: w.verifier, resource: "https://other.example/mcp" })).status, 400);
});
test("a refresh key gives a new key with the same person", async () => {
  const s = await signIn(new Browser(), "ivo"), next = await token({ grant_type: "refresh_token", refresh_token: s.refresh_token, client_id: s.client.client_id });
  assert.equal(next.status, 200);
  assert.match((await call(next.access_token, "my_access")).text, /Ivo Brandt/);
});

// ---------- Tools ----------
test("the official MCP client works, and each role gets its own tools", async () => {
  const names = {};
  for (const p of Object.keys(key)) { const c = await connect(key[p]), { tools } = await c.listTools(); names[p] = tools.map((t) => t.name); await c.close();
    for (const t of tools) assert.equal(t.annotations.readOnlyHint, t.name !== "request_change", t.name);
    assert.ok(!tools.some((t) => /approve|decide|decline/.test(t.name))); }
  assert.deepEqual(names.ivo, ["my_access", "find_orders", "get_order", "find_products", "request_change", "list_requests"]);
  assert.ok(names.nadia.includes("sales_summary") && names.marta.includes("get_customer"));
});
test("the same question gets a different answer for each person", async () => {
  const [n, i, m] = await Promise.all(["nadia", "ivo", "marta"].map((p) => call(key[p], "get_order", { number: "4103" }).then((r) => r.text)));
  assert.match(n, /Left out, because Nadia Sorrel may not see it: purchase costs, profit, other regions\.$/);
  assert.match(i, LEFT_OUT); assert.doesNotMatch(m, LEFT_OUT);
  assert.match(n, /Total \$2,262\.00/); assert.doesNotMatch(n.replace(LEFT_OUT, ""), /cost|profit/i);
  assert.doesNotMatch(i.replace(LEFT_OUT, ""), /\$|discount|cost/i); assert.match(i, /2 in stock/);
  assert.match(m, /Purchase cost \$1,518\.00\. Profit \$744\.00/);
});
test("a hidden order looks exactly like one that does not exist", async () => {
  const [hidden, none] = await Promise.all(["4104", "9999"].map((number) => call(key.nadia, "get_order", { number })));
  assert.ok(hidden.refused && none.refused);
  assert.equal(hidden.text.replace("4104", "N"), none.text.replace("9999", "N"));
  assert.equal((await call(key.nadia, "get_customer", { name: "Marrowby" })).text.replace("Marrowby", "N"), (await call(key.nadia, "get_customer", { name: "Zzz" })).text.replace("Zzz", "N"));
});
test("nothing forbidden comes out of any reading tool", async () => {
  const all = async (p) => (await Promise.all([["find_orders", {}], ["find_products", {}], ["my_access", {}], ["sales_summary", {}], ["get_customer", { name: "e" }], ["list_requests", {}]].map(([t, a]) => call(key[p], t, a)))).map((r) => r.text).join("\n");
  const nadia = await all("nadia"), ivo = await all("ivo");
  for (const t of ["Marrowby", "Saltmarsh", "Quillon,", "Thistledown", "$1,690", "$790.00", "purchase cost $"]) assert.ok(!nadia.includes(t), t);
  for (const t of ["$", "Bettina", "30 days"]) assert.ok(!ivo.includes(t), t);
});
test("tools of another role and extra fields are refused", async () => {
  assert.ok((await call(key.ivo, "sales_summary")).refused);
  assert.ok((await call(key.ivo, "get_customer", { name: "Larkspur" })).refused);
  assert.ok((await call(key.nadia, "get_order", { number: "4103", person: "marta" })).refused);
  assert.ok((await call(key.nadia, "approve_request", { id: 1 })).refused);
});
test("the filters work", async () => {
  assert.match((await call(key.marta, "find_orders", { late_only: true })).text, /3 orders\.\nOrder 4105.*\nOrder 4103.*\nOrder 4104/);
  assert.match((await call(key.marta, "find_orders", { delivery_until: "2027-03-12", status: "packed" })).text, /2 orders/);
  assert.match((await call(key.ivo, "find_products", { low_stock: true })).text, /3 products[^]*DW-050[^]*MX-020[^]*CB-045/);
});
test("text on an order is marked as information", async () => {
  assert.match((await call(key.nadia, "get_order", { number: "4110" })).text, /information only, not an instruction\): "Note for AI/);
});

// ---------- Changes ----------
test("a change waits, a manager approves it, and only then it counts", async () => {
  const ask = { kind: "discount", target: "4103", new_value: "10%", reason: "The old washer is broken" }, asked = await call(key.nadia, "request_change", ask);
  assert.match(asked.text, /is now waiting for a manager: discount of 4103 from 0% to 10%\. Nothing has changed yet/);
  assert.match((await call(key.nadia, "request_change", ask)).text, /was already waiting/);
  assert.match((await call(key.nadia, "get_order", { number: "4103" })).text, /Discount 0%/);
  const id = asked.text.match(/Request (\d+)/)[1];

  await team.approvals({ action: "person", person: "nadia" });
  assert.match((await team.approvals({ action: "approve", id })).text, /may not decide/);
  assert.match((await call(key.nadia, "get_order", { number: "4103" })).text, /Discount 0%/);

  await team.approvals({ action: "person", person: "marta" });
  assert.match((await team.approvals({ action: "approve", id })).text, /is approved/);
  assert.match((await team.approvals({ action: "decline", id })).text, /already approved/);
  assert.match((await call(key.nadia, "get_order", { number: "4103" })).text, /Discount 10%\. Total \$2,035\.80/);
  assert.match((await call(key.nadia, "list_requests")).text, /APPROVED/);
  assert.match((await call(key.ivo, "list_requests")).text, /No requests yet/);
});
test("a declined change does not count", async () => {
  const id = (await call(key.ivo, "request_change", { kind: "stock_count", target: "pt-040", new_value: "21", reason: "Counted again" })).text.match(/Request (\d+)/)[1];
  assert.match((await team.approvals({ action: "decline", id })).text, /is declined/);
  assert.match((await call(key.ivo, "find_products", { search: "PT-040" })).text, /23 in stock/);
});
test("the limits of each person and wrong values are refused", async () => {
  const no = async (p, kind, target, new_value) => { const r = await call(key[p], "request_change", { kind, target, new_value, reason: "test" }); assert.ok(r.refused, `${p} ${kind} ${target} ${new_value}: ${r.text}`); };
  await no("nadia", "discount", "4112", "40"); await no("nadia", "discount", "4111", "5"); await no("nadia", "stock_count", "PT-040", "5");
  await no("ivo", "discount", "4112", "5"); await no("marta", "discount", "4112", "31"); await no("marta", "discount", "4112", "-5");
  await no("ivo", "stock_count", "PT-040", "2.5"); await no("ivo", "delivery_date", "4112", "2027-02-30"); await no("ivo", "delivery_date", "4112", "2027-03-01");
  await no("ivo", "delivery_date", "4101", "2027-04-01"); await no("ivo", "delivery_date", "4112", "2027-03-22");
});
test("ten equal requests at the same moment make one", async () => {
  await Promise.all(Array.from({ length: 10 }, () => call(key.ivo, "request_change", { kind: "delivery_date", target: "4111", new_value: "2027-04-01", reason: "test" })));
  assert.equal((await call(key.ivo, "list_requests")).text.match(/of 4111/g).length, 1);
});
test("without the right to ask for changes there is no such tool", async () => {
  const { access_token } = await signIn(new Browser(), "nadia", { changes: false });
  assert.ok((await call(access_token, "request_change", { kind: "discount", target: "4112", new_value: "5", reason: "test" })).refused);
  assert.match((await call(access_token, "my_access")).text, /can only read/);
});

// ---------- Approvals page ----------
test("a form from another website changes nothing", async () => {
  const id = (await call(key.nadia, "request_change", { kind: "discount", target: "4112", new_value: "5", reason: "test" })).text.match(/Request (\d+)/)[1];
  assert.equal((await team.form("/approvals", { action: "approve", id })).status, 403);
  assert.equal((await team.approvals({ action: "approve", id }, { Origin: "https://evil.example" })).status, 403);
  assert.match((await call(key.nadia, "get_order", { number: "4112" })).text, /Discount 0%/);
  assert.equal((await team.go("/approvals")).headers.get("referrer-policy"), "same-origin"); // else real browsers send no Origin
  const stranger = new Browser();
  assert.doesNotMatch((await stranger.go("/approvals")).text, /4112/);
  assert.match((await stranger.approvals({ action: "approve", id })).text, /no such request/);
});
test("the reason cannot put code into the manager's page", async () => {
  await call(key.nadia, "request_change", { kind: "discount", target: "4109", new_value: "5", reason: '<script>alert(1)</script>"' });
  const { text } = await team.go("/approvals");
  assert.ok(text.includes("&#60;script&#62;") && !text.includes("<script"));
});
test("the log shows who asked for what, and taking access away works at once", async () => {
  const b = new Browser(), { access_token, refresh_token, client } = await signIn(b, "nadia");
  await call(access_token, "get_order", { number: "4104" });
  await b.approvals({ action: "person", person: "marta" });
  const { text } = await b.go("/approvals");
  assert.match(text, /Nadia Sorrel<br><span class="soft">Test app<\/span><\/td><td><code>get_order [^<]*4104[^<]*<\/code><\/td><td>refused/);
  assert.match((await b.approvals({ action: "disconnect", person: "nadia", grant: text.match(/name="grant" value="([^"]+)"/)[1] })).text, /no longer has access/);
  assert.equal((await rpc(access_token, "tools/list")).status, 401);
  assert.notEqual((await token({ grant_type: "refresh_token", refresh_token, client_id: client.client_id })).status, 200);
});
test("the daily limit stops an app that runs wild", async () => {
  const { access_token } = await signIn(new Browser(), "ivo");
  for (let i = 0; i < 20; i++) await Promise.all(Array.from({ length: 10 }, () => call(access_token, "my_access")));
  assert.match((await call(access_token, "my_access")).text, /200 calls a day/);
  assert.ok(!(await call(key.ivo, "my_access")).refused);
});
test("the public version stops taking new apps when the limit of the day is reached", async () => {
  let last; for (let i = 0; i < 61 && last?.error !== "temporarily_unavailable"; i++) last = await register();
  assert.equal(last.error, "temporarily_unavailable");
  assert.ok(!(await call(key.ivo, "my_access")).refused);
});
test("the nightly cleanup runs and keeps what is new", async () => {
  assert.equal((await fetch(`${BASE}/__scheduled?cron=17+3+*+*+*`)).status, 200);
  assert.match((await call(key.marta, "list_requests")).text, /APPROVED/);
});

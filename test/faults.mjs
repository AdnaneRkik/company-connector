// Do the tests notice mistakes? Builds one fault at a time into a copy of the project and runs the tests. node test/faults.mjs
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, cpSync, symlinkSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const FAULTS = [
  ["sales sees every region", "data.js", "CUSTOMERS.filter((c) => inArea(person, c))", "CUSTOMERS"],
  ["everybody gets the purchase costs", "data.js", "...(rights.costs && { cost }) }));", "cost }));"],
  ["the warehouse gets the totals", "data.js", "...(rights.prices && { discount, total })", "discount, total"],
  ["a hidden order is admitted", "tools.js", "    return o ? `Today is", "    if (!o && number === \"4104\") return { problem: `${person.name} may not see order ${number}.` };\n    return o ? `Today is"],
  ["notes are not marked as information", "tools.js", "o.note && outside(o.note)", "o.note"],
  ["changes without the right to ask for them", "tools.js", "if (mayAsk) {", "if (true) {"],
  ["no daily limit", "tools.js", "if (n >= DAILY_CALLS)", "if (false)"],
  ["what was left out is not said", "tools.js", "`\\nLeft out, because", "`\\nLeft out:"],
  ["anyone may approve", "changes.js", "if (!rightsOf(person).approves) return { problem: `${person.name} may not decide", "if (false) return { problem: `${person.name} may not decide"],
  ["no limit for discounts", "changes.js", "after > rights.maxDiscount", "after > 100"],
  ["waiting requests already count", "changes.js", "status = 'approved' ORDER BY", "status != 'declined' ORDER BY"],
  ["requests of another company can be approved", "changes.js", "WHERE id = ? AND workspace = ?\").bind(id, workspace)", "WHERE id = ?\").bind(id)"],
  ["the secret of the form is not checked", "index.js", 'form.get("token") !== session.token', "false"],
  ["forms from other websites are accepted", "index.js", 'request.headers.get("Origin") !== new URL(request.url).origin', "false"],
  ["browsers cannot send the approval form", "index.js", '"Referrer-Policy": "same-origin"', '"Referrer-Policy": "no-referrer"'],
  ["people who do not exist are accepted", "index.js", 'Object.hasOwn(PEOPLE, String(form.get("person"))) && PEOPLE[form.get("person")]', 'PEOPLE[form.get("person")]'],
  ["names can put code into the pages", "pages.js", 'String(v ?? "").replace(/[&<>"\']/g, (c) => `&#${c.charCodeAt(0)};`)', 'String(v ?? "")'],
  ["no limit for new apps", "index.js", "return (await count(env, what)) > Number(", "return (await count(env, what)) < 0 && Number("],
  ["the cleanup deletes what is new", "index.js", "DELETE FROM ${t} WHERE created < ?", "DELETE FROM ${t} WHERE created > ?"],
];
let missed = 0;
const jobs = [...FAULTS], total = jobs.length;
async function worker(n) {
  const dir = mkdtempSync(join(tmpdir(), "faults-"));
  for (const f of ["src", "test", "migrations", "package.json", "wrangler.jsonc"]) cpSync(f, join(dir, f), { recursive: true });
  symlinkSync(resolve("node_modules"), join(dir, "node_modules"));
  for (let job; (job = jobs.shift()); ) {
    const [name, file, right, wrong] = job, path = join(dir, "src", file), code = readFileSync(path, "utf8");
    if (!code.includes(right)) throw new Error(`Place for this fault not found: ${name}`);
    writeFileSync(path, code.replace(right, () => wrong));
    const out = await new Promise((done) => { let o = ""; const p = spawn(process.execPath, ["--test", "test/rights.test.mjs", "test/server.test.mjs"], { cwd: dir, env: { ...process.env, TEST_PORT: 8800 + n } }); p.stdout.on("data", (d) => (o += d)); p.on("close", () => done(o)); });
    writeFileSync(path, code);
    // A server that did not start is no proof that the tests noticed the mistake
    if (/did not start/.test(out)) { jobs.push(job); continue; }
    const by = [...new Set([...out.matchAll(/^✖ (.+?) \(/gm)].map((m) => m[1]))];
    if (!by.length) missed++;
    console.log(by.length ? "found " : "MISSED", `${name}: ${by[0] || ""}${by.length > 1 ? ` and ${by.length - 1} more` : ""}`);
  }
  unlinkSync(join(dir, "node_modules")); rmSync(dir, { recursive: true, force: true });
}
await Promise.all([1, 2, 3].map(worker));
console.log(`${total - missed} of ${total} faults found`);
process.exitCode = missed ? 1 : 0;

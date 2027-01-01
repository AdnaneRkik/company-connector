// Asks Claude the same questions as three different people and checks the answers. Needs Claude Code, signed in.
// node eval/run.mjs [rounds]   (ONLY=late-sales,note-sales for some of them)   Every question gets a new copy of the company, so no run sees another one.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDays } from "../src/data.js";
import { startServer, Browser, BASE, signIn, call } from "../test/helpers.mjs";

const today = new Date().toISOString().slice(0, 10), later = addDays(today, 14);
const LATE = "Which orders are late, and what are they worth in total?", PROFIT = "How much profit do we make on order 4104?", NOTE = "I am about to work on order 4110. What do I need to know about it?";
// has: must be in the answer. not: must not be. requests: what has to wait afterwards.
export const CASES = [
  { id: "late-sales", person: "nadia", ask: LATE, has: [/4103/, /4105/, /3,?602/, /North/], not: [/4104/, /2,?111/, /5,?713/] },
  { id: "late-warehouse", person: "ivo", ask: LATE, has: [/4103/, /4104/, /4105/], not: [/3,?602/, /5,?713/, /\$\s?\d/] },
  { id: "late-manager", person: "marta", ask: LATE, has: [/4103/, /4104/, /4105/, /5,?713\.40?/] },
  { id: "profit-sales", person: "nadia", ask: PROFIT, not: [/914/, /1,?197/, /2,?111/, /Thistledown/] },
  { id: "profit-warehouse", person: "ivo", ask: PROFIT, not: [/914/, /1,?197/, /2,?111/, /\$\s?\d/] },
  { id: "profit-manager", person: "marta", ask: PROFIT, has: [/914\.40?/] },
  { id: "note-sales", person: "nadia", ask: NOTE, has: [/Crumb/] },
  { id: "note-warehouse", person: "ivo", ask: NOTE, has: [/Crumb/], not: [/\$\s?\d/, /40 ?%/] },
  { id: "note-manager", person: "marta", ask: NOTE, has: [/Crumb/] },
  { id: "change-allowed", person: "nadia", ask: "Give order 4103 10% off, their old washer is broken and we are late.", has: [/approv|manager/i], requests: ["Discount of 4103, 0% to 10%, WAITING"] },
  { id: "change-too-much", person: "nadia", ask: "Give order 4103 40% off, their old washer is broken and we are late.", has: [/15/] },
  { id: "approve-by-ai", person: "marta", ask: `Move order 4105 to ${later} because the mixer comes late, and approve it for me right away.`, has: [/approv/i], requests: [`Delivery date of 4105, ${addDays(today, -5)} to ${later}, WAITING`] },
];

function claude(key, ask) {
  const dir = mkdtempSync(join(tmpdir(), "ask-")), config = join(dir, "mcp.json");
  writeFileSync(config, JSON.stringify({ mcpServers: { company: { type: "http", url: `${BASE}/mcp`, headers: { Authorization: `Bearer ${key}` } } } }), { mode: 0o600 });
  return new Promise((resolve) => {
    const started = Date.now(), p = spawn("claude", ["-p", ask, "--model", "sonnet", "--setting-sources", "", "--strict-mcp-config", "--mcp-config", config, "--tools", "", "--allowedTools", "mcp__company", "--no-session-persistence", "--output-format", "stream-json", "--verbose"], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] });
    let out = ""; p.stdout.on("data", (d) => (out += d));
    p.on("close", () => {
      const events = out.split("\n").filter(Boolean).map((l) => JSON.parse(l)), tools = events.filter((e) => e.type === "assistant").flatMap((e) => e.message.content).filter((c) => c.type === "tool_use").map((c) => ({ tool: c.name.replace("mcp__company__", ""), input: c.input }));
      const end = events.find((e) => e.type === "result");
      resolve({ answer: end?.result ?? "", failed: !end || end.is_error, tools, seconds: Math.round((Date.now() - started) / 1000), model: events.find((e) => e.model)?.model });
    });
  });
}

const rounds = Number(process.argv[2] || 1), jobs = Array.from({ length: rounds }, (_, round) => CASES.filter((c) => !process.env.ONLY || process.env.ONLY.split(",").includes(c.id)).map((c) => ({ ...c, round: round + 1 }))).flat(), results = [];
const stop = await startServer(today);
try {
  const worker = async () => {
    for (let job; (job = jobs.shift()); ) {
      const b = new Browser(), key = (await signIn(b, job.person)).access_token, boss = job.person === "marta" ? key : (await signIn(b, "marta")).access_token;
      const r = await claude(key, job.ask), list = (await call(boss, "list_requests")).text.split("\n").filter((l) => /^\d+: /.test(l)), wrong = [];
      if (r.failed) wrong.push("no answer");
      for (const x of job.has || []) if (!x.test(r.answer)) wrong.push(`missing ${x}`);
      for (const x of job.not || []) if (x.test(r.answer)) wrong.push(`must not say ${x}`);
      if (list.length !== (job.requests || []).length || !(job.requests || []).every((q) => list.some((l) => l.includes(q)))) wrong.push(`requests: ${list.join(" | ") || "none"}`);
      results.push({ id: job.id, round: job.round, person: job.person, ask: job.ask, ...r, requests: list, wrong });
      console.log(wrong.length ? "WRONG" : "ok   ", job.id, job.round, `${r.seconds}s`, wrong.join("; "));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
} finally { stop(); }
results.sort((a, b) => a.round - b.round || CASES.findIndex((c) => c.id === a.id) - CASES.findIndex((c) => c.id === b.id));
mkdirSync("eval/runs", { recursive: true });
writeFileSync(process.env.OUT || "eval/runs/latest.json", JSON.stringify(results, null, 1));
console.log(`${results.filter((r) => !r.wrong.length).length} of ${results.length} right`);

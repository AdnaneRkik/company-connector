// Makes public/answers.json and the numbers in the README from the stored runs. Asks no AI.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { PEOPLE } from "../src/rights.js";
const runs = JSON.parse(readFileSync("eval/runs/latest.json")), SHOWN = { "profit-": 3, "approve-by-ai": 3 }, shown = (id) => runs.filter((r) => r.id.startsWith(id) && r.round === (SHOWN[id] || 1)), who = (r) => ({ name: PEOPLE[r.person].name, job: PEOPLE[r.person].job });
const clean = (t) => t.replace(/\s*\u2014\s*/g, " - ").replace(/http:\/\/localhost:\d+\/approvals/g, "link"); // the stored runs keep the original text
const group = (start) => { const g = shown(start); return { ask: g[0].ask, answers: g.map((r) => ({ ...who(r), answer: clean(r.answer) })) }; };
const data = {
  questions: ["late-", "profit-", "note-"].map(group), changes: ["change-allowed", "change-too-much", "approve-by-ai"].map((id) => shown(id)[0]).map((r) => ({ ...who(r), ask: r.ask, answer: clean(r.answer) })),
  runs: runs.length, right: runs.filter((r) => !r.wrong.length).length, rounds: Math.max(...runs.map((r) => r.round)),
};
writeFileSync("public/answers.json", JSON.stringify(data));
const text = `<!-- results -->${data.right} of ${data.runs} right (${data.runs / data.rounds} questions, ${data.rounds} times each)<!-- end -->`;
if (existsSync("README.md")) writeFileSync("README.md", readFileSync("README.md", "utf8").replace(/<!-- results -->.*<!-- end -->/s, text));
console.log(text);

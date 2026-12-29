// Changes are only asked for here. They count after a person approved them on the approvals page. There is no tool for approving.
import { companyData, today } from "./data.js";
import { rightsOf } from "./rights.js";

export const KINDS = { delivery_date: "Delivery date", discount: "Discount", stock_count: "Stock count" };
export const show = (kind, value) => (kind === "discount" ? `${value}%` : kind === "stock_count" ? `${value} pieces` : value);

export const approvedChanges = async (env, workspace) =>
  (await env.DB.prepare("SELECT kind, target, after FROM requests WHERE workspace = ? AND status = 'approved' ORDER BY decided, id").bind(workspace).all()).results;

export const loadData = async (env, workspace, person) => companyData(person, env, await approvedChanges(env, workspace));

export const listRequests = async (env, workspace, person) => {
  const { results } = await env.DB.prepare("SELECT * FROM requests WHERE workspace = ? ORDER BY id DESC LIMIT 50").bind(workspace).all();
  return results.filter((r) => rightsOf(person).approves || r.asked_by === person.id).map((r) => ({ ...r, before: JSON.parse(r.before), after: JSON.parse(r.after) }));
};

const currentValue = (data, kind, target) => (kind === "stock_count" ? data.products.find((p) => p.sku === target)?.stock : data.orders.find((o) => o.number === target)?.[kind === "discount" ? "discount" : "delivery"]);

/** Checks a wish and stores it as waiting. Returns { request } or { problem }. */
export async function askForChange(env, workspace, person, app, { kind, target, new_value, reason }) {
  const rights = rightsOf(person);
  if (!rights.changes.includes(kind)) return { problem: `${person.name} may not ask for this kind of change (${kind}).` };
  const data = await loadData(env, workspace, person);
  target = target.trim().toUpperCase().replace(/^#/, "");
  const before = currentValue(data, kind, target);
  if (before === undefined) return { problem: kind === "stock_count" ? `There is no product ${target}.` : `There is no order ${target} that ${person.name} can see.` };

  let after = new_value.trim();
  if (kind === "delivery_date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(after) || Number.isNaN(Date.parse(after)) || new Date(Date.parse(after)).toISOString().slice(0, 10) !== after) return { problem: "The date has to look like 2027-01-31." };
    if (after < today(env)) return { problem: `${after} is in the past. Today is ${today(env)}.` };
    if (data.orders.find((o) => o.number === target).status === "delivered") return { problem: `Order ${target} is already delivered.` };
  } else {
    after = after.replace(/\s*(%|pieces?)$/i, "");
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(after)) return { problem: "The new value has to be a number of 0 or more." };
    after = Number(after);
    if (kind === "discount" && after > rights.maxDiscount) return { problem: `${person.name} may ask for up to ${rights.maxDiscount}% discount, not ${after}%.` };
    if (kind === "stock_count" && !Number.isInteger(after)) return { problem: "A stock count is a whole number." };
  }
  if (after === before) return { problem: `It is already ${show(kind, before)}.` };

  const waiting = await env.DB.prepare("SELECT id, after, asked_by FROM requests WHERE workspace = ? AND kind = ? AND target = ? AND status = 'waiting'").bind(workspace, kind, target).first();
  if (waiting) {
    if (JSON.parse(waiting.after) === after && waiting.asked_by === person.id) return { request: { id: waiting.id, kind, target, before, after }, again: true };
    return { problem: `Another request for this is already waiting (number ${waiting.id}). It has to be decided first.` };
  }
  try {
    const { id } = await env.DB.prepare("INSERT INTO requests (workspace, kind, target, before, after, reason, asked_by, app, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
      .bind(workspace, kind, target, JSON.stringify(before), JSON.stringify(after), reason.trim(), person.id, app, Date.now()).first();
    return { request: { id, kind, target, before, after } };
  } catch (error) {
    if (/UNIQUE/i.test(String(error))) return { problem: "Another request for this came in at the same moment. Please look at the list of requests." };
    throw error;
  }
}

/** Only called from the approvals page, never from a tool. */
export async function decide(env, workspace, person, id, approve) {
  if (!rightsOf(person).approves) return { problem: `${person.name} may not decide about requests.` };
  const r = await env.DB.prepare("SELECT * FROM requests WHERE id = ? AND workspace = ?").bind(id, workspace).first();
  if (!r) return { problem: "There is no such request." };
  if (r.status !== "waiting") return { problem: `This request was already ${r.status}.` };
  if (approve && JSON.stringify(currentValue(await loadData(env, workspace, person), r.kind, r.target)) !== r.before) return { problem: "The value has changed since this was asked for. Please decline it and ask again." };
  const done = await env.DB.prepare("UPDATE requests SET status = ?, decided_by = ?, decided = ? WHERE id = ? AND workspace = ? AND status = 'waiting'").bind(approve ? "approved" : "declined", person.id, Date.now(), id, workspace).run();
  return done.meta.changes ? { status: approve ? "approved" : "declined" } : { problem: "Somebody else was faster. Please load the page again." };
}

export const writeLog = (env, workspace, person, app, what, result) =>
  env.DB.prepare("INSERT INTO log (workspace, person, app, what, result, created) VALUES (?, ?, ?, ?, ?, ?)").bind(workspace, person.id, app, what.slice(0, 300), result, Date.now()).run();

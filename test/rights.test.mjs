// Who gets which fields. Runs without a server.
import test from "node:test";
import assert from "node:assert/strict";
import { PEOPLE, rightsOf } from "../src/rights.js";
import { CUSTOMERS, ORDERS } from "../src/company.js";
import { companyData, noteFor, salesSummary } from "../src/data.js";

const env = { SAMPLE_TODAY: "2027-03-10" }, { nadia, ivo, marta } = PEOPLE;
const keys = (value, found = new Set()) => { if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) { if (!Array.isArray(value)) found.add(k); keys(v, found); } return found; };

test("sales sees only the own region, with prices and without costs", () => {
  const d = companyData(nadia, env), north = CUSTOMERS.filter((c) => c.region === "North").map((c) => c.name);
  assert.deepEqual(d.customers.map((c) => c.name), north);
  assert.deepEqual(d.orders.map((o) => o.number), ORDERS.filter((o) => north.includes(o.customer)).map((o) => o.number));
  const k = keys(d);
  assert.ok(k.has("price") && k.has("total"));
  assert.ok(!k.has("cost") && !k.has("profit"));
});
test("the warehouse sees all orders, without any money or customer terms", () => {
  const d = companyData(ivo, env), k = keys(d);
  assert.equal(d.orders.length, 12);
  for (const f of ["price", "cost", "total", "discount", "profit", "contact", "terms", "creditLimit"]) assert.ok(!k.has(f), f);
});
test("the manager sees everything, and the sums are right", () => {
  const d = companyData(marta, env), s = salesSummary(d, marta);
  assert.equal(d.customers.length, 8);
  // Counted by hand from the list of orders
  const o = d.orders.find((x) => x.number === "4104");
  assert.deepEqual([o.total, o.cost, o.profit, o.late, o.delivery], [2111.4, 1197, 914.4, true, "2027-03-08"]);
  assert.equal(s.open.orders, 10);
  assert.equal(s.open.late, 3);
  assert.equal(s.open.value, Math.round(s.byCustomer.reduce((a, c) => a + c.value, 0) * 100) / 100);
  assert.equal(s.open.profit, Math.round((s.open.value - s.open.cost) * 100) / 100);
});
test("an approved change counts, for everybody and in the sums", () => {
  const approved = [{ kind: "discount", target: "4103", after: "10" }, { kind: "stock_count", target: "MX-020", after: "5" }, { kind: "delivery_date", target: "4103", after: '"2027-03-19"' }];
  const o = companyData(marta, env, approved).orders.find((x) => x.number === "4103");
  assert.deepEqual([o.total, o.delivery, o.late], [2035.8, "2027-03-19", false]);
  assert.equal(companyData(ivo, env, approved).products.find((p) => p.sku === "MX-020").stock, 5);
});

test("a note about our own costs reaches the manager only", () => {
  const note = "Waiting for the mixer. We pay the maker $612. The customer pays $900.", bought = noteFor(rightsOf(nadia), "We buy it at $612."), of = (p) => noteFor(rightsOf(p), note);
  assert.doesNotMatch(bought, /612/); assert.equal(of(marta), note); assert.equal(of(nadia), "Waiting for the mixer. The customer pays $900. (Part of this note is about our costs and was left out.)");
  assert.equal(of(ivo), "Waiting for the mixer. (Part of this note is about prices and was left out.)");
});

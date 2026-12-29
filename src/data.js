// Reads the company data for one person. Whatever the person may not see is left out here, before any tool gets it.
import { PRODUCTS, CUSTOMERS, ORDERS } from "./company.js";
import { rightsOf, inArea } from "./rights.js";

const DAY = 86400000;
const cents = (n) => Math.round(n * 100) / 100;
export const today = (env) => env.DEMO_TODAY || new Date().toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);

/** @param approved the approved changes of this workspace, oldest first */
export function companyData(person, env, approved = []) {
  const rights = rightsOf(person), now = today(env), changed = {};
  for (const c of approved) changed[`${c.kind}:${c.target}`] = JSON.parse(c.after);
  const customers = CUSTOMERS.filter((c) => inArea(person, c));
  const allProducts = PRODUCTS.map((p) => ({ ...p, stock: changed[`stock_count:${p.sku}`] ?? p.stock }));
  const priced = Object.fromEntries(allProducts.map((p) => [p.sku, p]));

  const products = allProducts.map(({ price, cost, ...p }) => ({ ...p, ...(rights.prices && { price }), ...(rights.costs && { cost }) }));

  const orders = ORDERS.filter((o) => customers.some((c) => c.name === o.customer)).map((o) => {
    const customer = CUSTOMERS.find((c) => c.name === o.customer);
    const discount = changed[`discount:${o.number}`] ?? o.discount, delivery = changed[`delivery_date:${o.number}`] ?? addDays(now, o.delivery);
    const list = o.lines.reduce((s, [sku, n]) => s + priced[sku].price * n, 0), cost = o.lines.reduce((s, [sku, n]) => s + priced[sku].cost * n, 0), total = cents(list * (1 - discount / 100));
    return {
      number: o.number, customer: o.customer, city: customer.city, placed: addDays(now, o.placed), delivery, status: o.status, late: o.status !== "delivered" && delivery < now, note: o.note,
      lines: o.lines.map(([sku, quantity]) => ({ sku, name: priced[sku].name, quantity, inStock: priced[sku].stock, ...(rights.prices && { price: priced[sku].price }) })),
      ...(rights.prices && { discount, total }), ...(rights.costs && { cost: cents(cost), profit: cents(total - cost) }),
    };
  });
  return { today: now, products, orders, customers: rights.customers ? customers : [] };
}

export function salesSummary(data, person) {
  const open = data.orders.filter((o) => o.status !== "delivered"), sum = (list, k) => cents(list.reduce((s, o) => s + o[k], 0)), rights = rightsOf(person);
  const line = (list) => ({ orders: list.length, late: list.filter((o) => o.late).length, value: sum(list, "total"), ...(rights.costs && { cost: sum(list, "cost"), profit: sum(list, "profit") }) });
  const names = [...new Set(open.map((o) => o.customer))].sort();
  return { open: line(open), byCustomer: names.map((name) => ({ customer: name, ...line(open.filter((o) => o.customer === name)) })) };
}

// Who may see and ask for what. The server decides this on every call. The AI cannot change it.
export const PEOPLE = {
  nadia: { id: "nadia", name: "Nadia Sorrel", job: "Sales, North", role: "sales", region: "North" },
  ivo: { id: "ivo", name: "Ivo Brandt", job: "Warehouse", role: "warehouse" },
  marta: { id: "marta", name: "Marta Quill", job: "Manager", role: "manager" },
};

export const ROLES = {
  sales: {
    sees: "customers, orders and selling prices of their region, and stock", hidden: "purchase costs, profit, other regions",
    prices: true, costs: false, customers: true, changes: ["delivery_date", "discount"], maxDiscount: 15, approves: false,
  },
  warehouse: {
    sees: "all orders and stock, with shelves", hidden: "prices, discounts, costs, customer contacts and terms",
    prices: false, costs: false, customers: false, changes: ["delivery_date", "stock_count"], maxDiscount: 0, approves: false,
  },
  manager: {
    sees: "everything, with purchase costs and profit", hidden: "nothing",
    prices: true, costs: true, customers: true, changes: ["delivery_date", "discount", "stock_count"], maxDiscount: 30, approves: true,
  },
};

export const rightsOf = (person) => ROLES[person.role];
export const inArea = (person, customer) => !person.region || customer.region === person.region;

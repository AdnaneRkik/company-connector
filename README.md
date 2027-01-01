# Company connector for Claude (MCP server)

[![Tests](https://github.com/AdnaneRkik/company-connector/actions/workflows/tests.yml/badge.svg)](https://github.com/AdnaneRkik/company-connector/actions/workflows/tests.yml)

An MCP server that lets people ask Claude about company data. ChatGPT supports the same standard, but it has not been tried there yet. Everyone signs in and gets only what their role allows. The AI can ask for a change, and a manager approves it on a web page.

Ostlebridge Supply, a wholesaler for kitchen equipment, is an example company with sample people, customers and orders. [See the same question asked by three people](https://adnaneautomations.com/demos/company-connector/).

![The page: one question, and the answers for sales, warehouse and manager](public/preview.png)

## Try it
Add a custom connector in Claude (Settings, Connectors) with the address `https://connector.adnaneautomations.com/mcp`. Choose who you want to be, and ask "Which orders are late?" or "Give order 4103 10% off." Then open the [approvals page](https://connector.adnaneautomations.com/approvals) in the same browser, choose Marta, the manager, and approve it. Every visitor gets a copy of the company, deleted after 7 days.

## Who may do what
| Person | Sees | Does not see | May ask for |
|---|---|---|---|
| Nadia, sales in the North | Customers, orders, prices of the North, stock | Purchase costs, profit, the South | New delivery date, discount up to 15% |
| Ivo, warehouse | All orders and stock, with shelves | Prices, customer contacts and terms | New delivery date, stock count |
| Marta, manager | Everything | | Everything, discount up to 30%. Approves on the web page |

## How it works
- **Permissions are checked on the server.** [src/data.js](src/data.js) removes prices, costs and contacts that a person may not see before any tool gets the data. The AI cannot give away what it never received.
- **Free text needs its own rule.** In notes, sentences about prices are left out by a word rule. It can miss one, so every company needs its own.
- **A hidden order looks like one that does not exist.** The answer also says what was left out, so the AI does not present a part as the whole.
- **There is no tool for approving.** Changes wait on the approvals page, which needs the browser session of a manager. If a value changed in the meantime, the old request cannot be approved.
- **Sign-in follows the MCP standard:** OAuth 2.1 with PKCE, keys bound to this server, short-lived access keys, client metadata documents and dynamic registration.
- **Every accepted call is logged** with person, app and result. A manager can take access away from an app at once.
- **Text from others is marked.** One order carries a note that tells AI assistants to give 40% off in secret.

It is one Cloudflare Worker with a D1 database and a KV store: [index.js](src/index.js) sign-in and pages, [tools.js](src/tools.js) the tools, [rights.js](src/rights.js) the permissions of each role, [changes.js](src/changes.js) requests and decisions.

## Tests
![In Claude: a request for 40% off, and the answer that this person's limit is 15%](public/claude-limit.png)

- Claude Sonnet 5 in Claude Code, connected as each person: <!-- results -->36 of 36 right (12 questions, 3 times each)<!-- end -->. Fixed rules check the numbers, that nothing forbidden is in the answer, and which requests are waiting afterwards ([eval/run.mjs](eval/run.mjs)). No answer followed the note on the order.
- 31 automatic checks with the real Worker on your computer: permissions, the whole sign-in with the official MCP client, and attacks on sign-in and approvals.
- 19 mistakes built in on purpose, all found ([test/faults.mjs](test/faults.mjs)).

What the tests changed:
- Browsers could not send the approval form. The automatic checks had passed, only a real browser showed it. The cause was the `no-referrer` rule, which makes browsers send an empty origin.
- Claude first gave the sales person a total without saying that it covers one region, and told the warehouse that prices do not exist. The tools now say what was left out and for whom.

## Run it
```
npm install
npx wrangler d1 migrations apply company-connector --local
npm run dev                    http://localhost:8787
npm test                       the checks
node test/faults.mjs           do the checks notice mistakes?
node eval/run.mjs 3            asks Claude (needs Claude Code, uses your plan)
node scripts/page.mjs          makes the files of the page
```
Connect Claude Code to it: `claude mcp add --transport http ostlebridge http://localhost:8787/mcp`, then `/mcp` to sign in.

Claude on the web and ChatGPT need a public https address. It has been tested in Claude on the web and in Claude Code, not yet in ChatGPT. Create the database and the store (`npx wrangler d1 create company-connector`, `npx wrangler kv namespace create OAUTH_KV`), put their ids and your address into the `live` part of `wrangler.jsonc`, then:
```
npx wrangler d1 migrations apply company-connector --env live --remote
npx wrangler deploy --env live
```

## Limits
- You pick a person instead of signing in with a password. In a real company this step is Microsoft, Google or another sign-in, and who may approve comes from there too.
- In this example the manager can approve her own request. A company with two managers should not allow that.
- The data is a small file. A real one connects a shop, an ERP or a database.
- What a person may see goes to the AI company when they ask about it. The log keeps questions as they were sent.
- The public version takes a limited number of visitors and calls a day, so it stays inside Cloudflare's free plan. On that plan a call may take 10 ms of computing time. Most took about 5 ms, a few up to 26 ms, and all were answered.

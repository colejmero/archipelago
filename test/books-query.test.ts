/**
 * books-query: each question on made-up rows, and the remote client paging
 * a fake MCP endpoint. Merchants and amounts are invented.
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { Outcome } from "../spec/action.ts";
import type { Json } from "../spec/common.ts";
import { testMap, type TestMap } from "../sdk/testing.ts";
import { interpret, type RawItem } from "../plugins/books-query/books.ts";
import { main } from "../plugins/books-query/cli.ts";
import { normaliseMerchant, parseMoney } from "../plugins/books-query/fields.ts";
import server from "../plugins/books-query/index.ts";
import { firstJson, pullBooks } from "../plugins/books-query/remote.ts";
import type { Spend, Split, Timing, Unreviewed } from "../plugins/books-query/queries.ts";
import stub from "../plugins/books-query/stub.ts";
import view from "../plugins/books-query/view.ts";

/** The check list's type, named here so the import stays a value the quality test can use. */
type Checks = { checks: { code: string; ids: string[]; message: string }[] };
type Subs = { subscriptions: { merchant: string; months: string[]; typical: number; jumps: { from: string; to: string; before: number; after: number; delta: number }[] }[] };

function answered<T>(out: Outcome): T {
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) throw new Error("refused");
  assert.equal(out.change, undefined);
  return out.output as T;
}

async function make(map: TestMap, type: string, title: string, fields: Json): Promise<string> {
  const out = await map.person.act("items.create", { type, title, fields });
  assert.equal(out.ok, true, JSON.stringify(out));
  if (!out.ok) throw new Error("refused");
  return (out.output as { id: string }).id;
}

interface Seed {
  map: TestMap;
  cafeA: string;
  cafeB: string;
  header: string;
  payroll: string;
  badDeposit: string;
  hardware: string;
  cloudJan: string;
  cloudFeb: string;
  cloudMar: string;
  cloudApr: string;
  supplies: string;
  lunch: string;
  office: string;
  mystery: string;
  loose: string;
  march: string;
}

async function seed(): Promise<Seed> {
  const map = await testMap([server, view], { extra: [stub] });
  const settings = await make(map, "books.settings", "Northwind dates", {
    incorporated_on: "2024-03-01",
    hst_registered_on: "2024-06-01",
    year_end: "12-31",
  });
  void settings;
  const january = await make(map, "books.statement", "Northwind card January", {
    issuer: "Northwind Bank",
    account: "4521",
    period: "2024-01-01/2024-01-31",
    filename: "northwind-2024-01.pdf",
    paid_by: "company",
  });
  const march = await make(map, "books.statement", "Northwind card March", {
    issuer: "Northwind Bank",
    account: "4521",
    period: "2024-03-01/2024-03-31",
    filename: "northwind-2024-06.pdf",
    paid_by: "company",
  });
  const personal = await make(map, "books.statement", "Harbour card April", {
    issuer: "Harbour Card",
    account: "0099",
    period: "2024-04-01/2024-04-30",
    filename: "harbour-2024-04.pdf",
    paid_by: "owner",
  });
  const petty = await make(map, "books.statement", "Petty cash May", {
    issuer: "Cash",
    account: "Petty",
    period: "2024-05-01/2024-05-31",
    filename: "petty-2024-05.pdf",
    paid_by: "shared",
  });
  const on = (statement: string, date: string, merchant: string, amount: number, extra: Record<string, Json> = {}) =>
    make(map, "books.charge", merchant, { date, merchant, amount, statement, review: "none", ...extra });
  const cafeA = await on(january, "2024-01-10", "SQ *NORTHWIND CAFE TORONTO ON", 12.5);
  const cafeB = await on(january, "2024-01-10", "NORTHWIND CAFE", 12.5);
  const header = await on(january, "2024-01-12", "Interest rate 19.99% per annum", 19.99);
  const payroll = await on(january, "2024-01-20", "Direct deposit payroll", -2500);
  const badDeposit = await on(january, "2024-01-21", "Direct deposit payroll", 80);
  const hardware = await on(january, "2024-01-22", "Northwind Hardware", -15, { review: "new" });
  const cloudJan = await on(january, "2024-01-25", "PAYPAL *NORTHWIND CLOUD", 20);
  const cloudFeb = await make(map, "books.charge", "PAYPAL *NORTHWIND CLOUD", {
    date: "2024-02-05",
    merchant: "PAYPAL *NORTHWIND CLOUD",
    amount: 20,
    review: "none",
  });
  const linked = await map.person.act("items.link", { type: "books.on_statement", from: cloudFeb, to: march });
  assert.equal(linked.ok, true, JSON.stringify(linked));
  const cloudMar = await on(march, "2024-03-05", "PAYPAL *NORTHWIND CLOUD", 20);
  const cloudApr = await on(march, "2024-04-05", "PAYPAL *NORTHWIND CLOUD", 30);
  const supplies = await on(january, "2024-02-15", "Northwind Supplies", 40, { review: "new", category: "Supplies" });
  const lunch = await on(personal, "2024-04-02", "Harbour Lunch", 18);
  const office = await on(march, "2024-07-01", "Northwind Office", 100, { category: "Supplies" });
  const mystery = await on(petty, "2024-05-03", "Mystery Vendor", 9, { review: "new" });
  const loose = await make(map, "books.charge", "Loose Change", { date: "2024-05-04", merchant: "Loose Change", amount: 5, review: "new" });
  return { map, cafeA, cafeB, header, payroll, badDeposit, hardware, cloudJan, cloudFeb, cloudMar, cloudApr, supplies, lunch, office, mystery, loose, march };
}

test("merchant names lose the processor, the city and the province", () => {
  assert.equal(normaliseMerchant("SQ *NORTHWIND CAFE TORONTO ON"), "Northwind Cafe");
  assert.equal(normaliseMerchant("PAYPAL *NORTHWIND CLOUD"), "Northwind Cloud");
  assert.equal(normaliseMerchant("SQ *NORTHWIND CAFE TORONTO ON", { aliases: { "northwind cafe": "Northwind Coffee" } }), "Northwind Coffee");
  assert.equal(parseMoney("($12.50)"), -12.5);
  assert.equal(parseMoney("$1,234.56"), 1234.56);
});

test("aliases and a credit are read without the canonical field names", () => {
  const books = interpret([
    {
      id: "c",
      type: "books.charge",
      fields: { description: "Widget", credit: 10, postedOn: "2 Jan 2024", amount: "($12.50)" },
    },
  ]);
  // amount wins over credit when both are present.
  assert.equal(books.charges[0]?.amount, -12.5);
  assert.equal(books.charges[0]?.date, "2024-01-02");
  assert.equal(books.charges[0]?.merchant, "Widget");
  const creditOnly = interpret([{ id: "d", type: "books.charge", fields: { description: "Widget", credit: 10, posted_on: "03/04/2024" } }]);
  assert.equal(creditOnly.charges[0]?.amount, -10);
  assert.equal(creditOnly.charges[0]?.dateUnreadable, true);
  assert.equal(creditOnly.charges[0]?.date, undefined);
});

test("the plugin does not define the books types", async () => {
  const map = await testMap([server]);
  try {
    assert.equal(map.registered().some((r) => r.startsWith("type books.")), false);
    assert.ok(map.registered().includes("action books-query.spend"));
    assert.equal((await map.person.act("books-query.page", { type: "work" })).ok, false);
    assert.deepEqual(await map.unload(), []);
    assert.deepEqual(map.errors, []);
  } finally {
    await map.close();
  }
});

test("spend, split, timing, review, repeating charges and the checks", async () => {
  const s = await seed();
  try {
    const cursor = await s.map.graph.now();
    const spend = answered<Spend>(await s.map.person.act("books-query.spend", {}));
    assert.equal(spend.total, 287);
    assert.equal(spend.convention, "expenses_positive");
    assert.equal(spend.rows.find((r) => r.key === "Northwind Cafe")?.spent, 25);
    assert.equal(spend.rows.find((r) => r.key === "Northwind Cloud")?.spent, 90);
    assert.equal(spend.excluded.headers, 1);
    assert.equal(spend.excluded.sign, 2);
    assert.equal(spend.rows.some((r) => r.key === "Interest Rate"), false);

    const ranged = answered<Spend>(await s.map.person.act("books-query.spend", { from: "2024-03-01", to: "2024-03-31" }));
    assert.equal(ranged.total, 20);
    assert.deepEqual(ranged.rows.map((r) => r.key), ["Northwind Cloud"]);

    const byCategory = answered<Spend>(await s.map.person.act("books-query.spend", { by: "category" }));
    assert.equal(byCategory.rows.find((r) => r.key === "Supplies")?.spent, 140);
    assert.equal(byCategory.rows.find((r) => r.key === "Uncategorised")?.spent, 147);

    const aliased = answered<Spend>(await s.map.agent.act("books-query.spend", { aliases: { "Northwind Cafe": "Northwind Coffee" } }));
    assert.equal(aliased.rows.find((r) => r.key === "Northwind Coffee")?.spent, 25);

    const split = answered<Split>(await s.map.person.act("books-query.split", {}));
    assert.equal(split.company.spent, 255);
    assert.equal(split.company.count, 11);
    assert.equal(split.owner.spent, 18);
    assert.equal(split.owner.count, 1);
    assert.equal(split.ambiguous.count, 2);
    assert.equal(split.ambiguous.spent, 14);
    assert.deepEqual(split.ambiguous.items.map((i) => i.reason).sort(), ["no_statement", "paid_by"]);
    assert.equal(split.ambiguous.items.some((i) => i.id === s.cloudFeb), false);

    const timing = answered<Timing>(await s.map.person.act("books-query.timing", {}));
    assert.equal(timing.incorporated_on, "2024-03-01");
    assert.equal(timing.hst_registered_on, "2024-06-01");
    assert.equal(timing.year_end, "12-31");
    assert.equal(timing.pre_incorporation.length, 8);
    assert.ok(timing.pre_incorporation.some((r) => r.id === s.supplies));
    assert.equal(timing.before_hst.length, 13);
    assert.ok(timing.before_hst.some((r) => r.id === s.lunch));
    assert.equal(timing.before_hst.some((r) => r.id === s.office), false);
    assert.equal(timing.pre_incorporation.some((r) => r.id === s.lunch), false);
    assert.deepEqual(timing.eligible.map((r) => r.id), [s.office]);
    assert.equal(timing.pre_incorporation.some((r) => r.id === s.header), false);

    const waiting = answered<Unreviewed>(await s.map.person.act("books-query.unreviewed", {}));
    assert.equal(waiting.count, 4);
    assert.deepEqual(waiting.charges.map((c) => c.id).sort(), [s.hardware, s.supplies, s.mystery, s.loose].sort());

    const subs = answered<Subs>(await s.map.person.act("books-query.recurring", {}));
    assert.equal(subs.subscriptions.length, 1);
    assert.equal(subs.subscriptions[0]?.merchant, "Northwind Cloud");
    assert.deepEqual(subs.subscriptions[0]?.months, ["2024-01", "2024-02", "2024-03", "2024-04"]);
    assert.equal(subs.subscriptions[0]?.typical, 20);
    assert.equal(subs.subscriptions[0]?.jumps.length, 1);
    assert.deepEqual(subs.subscriptions[0]?.jumps[0], { from: "2024-03", to: "2024-04", before: 20, after: 30, delta: 10, pct: 0.5 });

    const quality = answered<Checks>(await s.map.person.act("books-query.quality", {}));
    const of = (code: string) => quality.checks.filter((c) => c.code === code);
    assert.deepEqual(of("sign.deposit").flatMap((c) => c.ids), [s.badDeposit]);
    assert.deepEqual(of("sign.spend").flatMap((c) => c.ids), [s.hardware]);
    assert.equal(of("sign.deposit").some((c) => c.ids.includes(s.payroll)), false);
    assert.equal(of("header.rate").length, 1);
    assert.equal(of("header.rate")[0]?.ids[0], s.header);
    assert.equal(of("coverage.gap").length, 1);
    assert.match(of("coverage.gap")[0]!.message, /2024-02-01/);
    assert.match(of("coverage.gap")[0]!.message, /2024-02-29/);
    assert.equal(of("coverage.overlap").length, 0);
    assert.equal(of("filename.period").length, 1);
    assert.match(of("filename.period")[0]!.message, /northwind-2024-06\.pdf/);
    assert.deepEqual(of("filename.period")[0]?.ids, [s.march]);
    assert.equal(of("duplicate.possible").length, 1);
    assert.deepEqual(of("duplicate.possible")[0]?.ids.sort(), [s.cafeA, s.cafeB].sort());

    const bad = await s.map.person.act("books-query.spend", { from: "2024-05-01", to: "2024-01-01" });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.match(bad.refused.message, /from is after to/);
    const strip = await s.map.person.act("books-query.spend", { strip: ["("] });
    assert.equal(strip.ok, false);
    if (!strip.ok) assert.equal(strip.refused.code, "books-query.strip");

    assert.equal((await s.map.graph.since({ after: cursor })).items.length, 0);
    assert.deepEqual(s.map.errors, []);
  } finally {
    await s.map.close();
  }
});

test("timing is refused when the company dates are not on the map, and a page follows its cursor", async () => {
  const map = await testMap([server], { extra: [stub] });
  try {
    const refused = await map.person.act("books-query.timing", {});
    assert.equal(refused.ok, false);
    if (!refused.ok) assert.match(refused.refused.message, /incorporated_on/);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await make(map, "books.charge", `Charge ${i}`, { date: "2024-04-01", merchant: `Merchant ${i}`, amount: 1 + i, review: "none" }));
    const cursor = await map.graph.now();
    const seen = new Set<string>();
    let after: string | undefined;
    let pages = 0;
    do {
      const page = answered<{ items: { id: string; type: string }[]; next?: string }>(await map.person.act("books-query.page", { type: "books.charge", limit: 2, ...(after ? { after } : {}) }));
      pages += 1;
      for (const item of page.items) {
        assert.equal(item.type, "books.charge");
        assert.equal(seen.has(item.id), false);
        seen.add(item.id);
      }
      after = page.next;
    } while (after);
    assert.equal(pages, 3);
    assert.deepEqual([...seen].sort(), ids.sort());
    assert.equal((await map.graph.since({ after: cursor })).items.length, 0);
    assert.deepEqual(await map.unload(), []);
    assert.deepEqual(map.errors, []);
  } finally {
    await map.close();
  }
});

test("a posted date and a debit are read, and the view unloads with the actions", async () => {
  const map = await testMap([server, view], { extra: [stub] });
  try {
    assert.ok(map.registered().includes("fill center books-query/books"));
    const statement = await make(map, "books.statement", "Harbour", {
      bank: "Harbour Card",
      account_name: "0099",
      period_start: "2024-04-01",
      period_end: "2024-04-30",
      file_name: "harbour-2024-04.pdf",
      payer: "personal",
    });
    await make(map, "books.charge", "Lunch", { posted_on: "2024-04-02", description: "TST* HARBOUR LUNCH OTTAWA ON", debit: 18, statement, reviewed: "none" });
    const spend = answered<Spend>(await map.person.act("books-query.spend", {}));
    assert.equal(spend.rows[0]?.key, "Harbour Lunch");
    assert.equal(spend.rows[0]?.spent, 18);
    const split = answered<Split>(await map.person.act("books-query.split", {}));
    assert.equal(split.owner.count, 1);
    assert.equal(split.company.count, 0);
    assert.deepEqual(await map.unload(), []);
    assert.deepEqual(map.errors, []);
  } finally {
    await map.close();
  }
});

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, value: Json | undefined, session?: string): void {
  if (session) res.setHeader("mcp-session-id", session);
  if (value === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
}

test("the remote client pages the map and keeps a pre-incorporation charge and a sign anomaly", async () => {
  const rows: RawItem[] = [
    { id: "settings", type: "books.settings", fields: { incorporated_on: "2024-03-01", hst_registered_on: "2024-06-01", year_end: "12-31" } },
    { id: "statement", type: "books.statement", fields: { title: "Northwind card", issuer: "Northwind Bank", account: "4521", period: "2024-01-01/2024-12-31", paid_by: "company", filename: "northwind-2024.pdf" } },
    { id: "pre", type: "books.charge", fields: { date: "2024-02-01", merchant: "Northwind Hardware", amount: 40, review: "none" }, links: [{ id: "l1", type: "books.on_statement", from: "pre", to: "statement" }] },
    { id: "cafe", type: "books.charge", fields: { date: "2024-02-10", merchant: "Northwind Cafe", amount: 10, review: "none", statement: "statement" } },
    { id: "office", type: "books.charge", fields: { date: "2024-04-01", merchant: "Northwind Office", amount: 15, review: "none", statement: "statement" } },
    { id: "deposit", type: "books.charge", fields: { date: "2024-04-02", merchant: "Direct deposit payroll", amount: 80, review: "none", statement: "statement" } },
    { id: "after", type: "books.charge", fields: { date: "2024-07-01", merchant: "Northwind Office", amount: 20, review: "new", statement: "statement" } },
  ];
  const byType = {
    "books.settings": rows.filter((r) => r.type === "books.settings"),
    "books.statement": rows.filter((r) => r.type === "books.statement"),
    "books.charge": rows.filter((r) => r.type === "books.charge"),
  };
  const cursors: string[] = [];
  const auths: string[] = [];
  const sessions: (string | undefined)[] = [];
  const serverHttp = createServer(async (req, res) => {
    auths.push(String(req.headers.authorization));
    sessions.push(typeof req.headers["mcp-session-id"] === "string" ? req.headers["mcp-session-id"] : undefined);
    const body = JSON.parse(await readBody(req)) as { id?: number; method?: string; params?: { arguments?: { input?: { type?: string; after?: string; limit?: number } } } };
    if (body.method === "initialize") return send(res, 200, { jsonrpc: "2.0", id: body.id ?? null, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "0" } } }, "sess-1");
    if (body.method === "notifications/initialized") return send(res, 202, undefined);
    if (req.headers["mcp-session-id"] !== "sess-1") return send(res, 404, { jsonrpc: "2.0", id: body.id ?? null, error: { code: -32001, message: "Session not found" } });
    const input = body.params?.arguments?.input ?? {};
    const all = byType[input.type as keyof typeof byType] ?? [];
    const start = input.after ? Number(input.after) : 0;
    const limit = input.limit ?? 200;
    const items = all.slice(start, start + limit);
    const nextIndex = start + items.length;
    const next = nextIndex < all.length ? String(nextIndex) : undefined;
    if (input.type === "books.charge") cursors.push(input.after ?? "");
    const output = { type: input.type, limit, items, ...(next ? { next } : {}) };
    send(res, 200, { jsonrpc: "2.0", id: body.id ?? null, result: { content: [{ type: "text", text: JSON.stringify({ output }) + "\n\nNoted." }] } });
  });
  await new Promise<void>((ok) => serverHttp.listen(0, "127.0.0.1", () => ok()));
  const port = (serverHttp.address() as AddressInfo).port;
  try {
    const pulled = await pullBooks({ url: `http://127.0.0.1:${port}/mcp`, token: "test-token", limit: 2 });
    assert.deepEqual(pulled.map((r) => r.id), rows.map((r) => r.id));
    assert.deepEqual(cursors, ["", "2", "4"]);
    assert.ok(auths.every((a) => a === "Bearer test-token"));
    assert.equal(sessions[0], undefined);
    assert.ok(sessions.slice(1).every((s) => s === "sess-1"));
    const books = interpret(pulled);
    const local = interpret(rows);
    const timing = (await import("../plugins/books-query/queries.ts")).timing;
    const quality = (await import("../plugins/books-query/queries.ts")).quality;
    assert.deepEqual(timing(books).pre_incorporation.map((r) => r.id), timing(local).pre_incorporation.map((r) => r.id));
    assert.deepEqual(timing(books).eligible.map((r) => r.id), ["after"]);
    assert.ok(timing(books).pre_incorporation.some((r) => r.id === "pre"));
    assert.deepEqual(quality(books).checks.filter((c) => c.code === "sign.deposit").flatMap((c) => c.ids), ["deposit"]);
    assert.equal(quality(books).checks.some((c) => c.code === "sign.deposit" && c.ids.includes("cafe")), false);
  } finally {
    await new Promise<void>((ok, fail) => serverHttp.close((err) => (err ? fail(err) : ok())));
  }
});

test("a page that writes is refused, and the token is not repeated", async () => {
  const serverHttp = createServer(async (req, res) => {
    const body = JSON.parse(await readBody(req)) as { id?: number; method?: string };
    if (body.method === "initialize") return send(res, 200, { jsonrpc: "2.0", id: body.id ?? null, result: {} }, "sess-2");
    if (body.method === "notifications/initialized") return send(res, 202, undefined);
    const output = { items: [], change: "c_secret" };
    // The change sits beside output, which is what a writing action returns.
    send(res, 200, { jsonrpc: "2.0", id: body.id ?? null, result: { content: [{ type: "text", text: JSON.stringify({ output: { items: [] }, change: "c_wrote" }) }] } });
    void output;
  });
  await new Promise<void>((ok) => serverHttp.listen(0, "127.0.0.1", () => ok()));
  const port = (serverHttp.address() as AddressInfo).port;
  try {
    await assert.rejects(pullBooks({ url: `http://127.0.0.1:${port}/mcp`, token: "super-secret", limit: 2 }), /c_wrote/);
    try {
      await pullBooks({ url: `http://127.0.0.1:${port}/mcp`, token: "super-secret", limit: 2 });
    } catch (e) {
      assert.equal((e as Error).message.includes("super-secret"), false);
    }
  } finally {
    await new Promise<void>((ok, fail) => serverHttp.close((err) => (err ? fail(err) : ok())));
  }
});

test("the command requires a token and does not fetch a bad date", async () => {
  const errors: string[] = [];
  const io = { log: () => {}, error: (line: string) => errors.push(line) };
  assert.equal(await main([], {}, io), 2);
  errors.length = 0;
  let fetched = false;
  const code = await main(["spend", "--from", "March"], { ARCHIPELAGO_TOKEN: "super-secret", ARCHIPELAGO_URL: "http://127.0.0.1:9/mcp" }, io, async () => {
    fetched = true;
    throw new Error("fetched");
  });
  assert.equal(code, 1);
  assert.equal(fetched, false);
  assert.equal(errors.join("\n").includes("super-secret"), false);
  errors.length = 0;
  const missing = await main(["seen"], {}, io, async () => {
    throw new Error("fetched");
  });
  assert.equal(missing, 1);
  assert.match(errors.join("\n"), /ARCHIPELAGO_TOKEN/);
  assert.ok(firstJson('{"output":{"ok":true}}\n\nNoted.'));
  const parsed = firstJson('{"output":{"total":1}}\n\nNoted.');
  assert.deepEqual(parsed, { output: { total: 1 } });
});

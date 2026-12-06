/**
 * The questions, over rows already read. Nothing here touches the map.
 * Spending is the money going out. The sign of a stored amount is not
 * trusted: deposits on a live map have been negative while purchases were
 * positive, so the majority of purchase-like lines decides, and a line
 * that breaks it is reported rather than added in.
 */
import type { Json } from "../../spec/common.ts";
import { Refused } from "../../spec/common.ts";
import type { Books, Charge, Statement } from "./books.ts";
import { addDays, dayOf, dollarsOf, formatMoney, monthsBetween, type NormaliseOpts } from "./fields.ts";

const by = { plugin: "books-query" };

export interface Range {
  from?: string;
  to?: string;
  by?: "merchant" | "category";
  aliases?: Record<string, string>;
  strip?: string[];
  /** How many rows of a list to return. The rest are counted in `more`. */
  limit?: number;
}

export interface SpendRow {
  key: string;
  spent: number;
  count: number;
}

export interface Spend {
  charges: number;
  statements: number;
  from?: string;
  to?: string;
  by: "merchant" | "category";
  convention: "expenses_positive" | "expenses_negative" | "unknown";
  rows: SpendRow[];
  total: number;
  excluded: { headers: number; undated: number; out_of_range: number; sign: number; no_amount: number };
  problem?: string;
}

export interface Side {
  count: number;
  spent: number;
  ids: string[];
  more: number;
}

export interface Split {
  charges: number;
  company: Side;
  owner: Side;
  ambiguous: { count: number; spent: number; items: { id: string; merchant: string; date?: string; amount?: number; reason: string }[]; more: number };
}

export interface TimingRow {
  id: string;
  date?: string;
  merchant: string;
  amount?: number;
  statementId?: string;
}

export interface Timing {
  incorporated_on?: string;
  hst_registered_on?: string;
  year_end?: string;
  missing: string[];
  pre_incorporation: TimingRow[];
  before_hst: TimingRow[];
  eligible: TimingRow[];
  undated: TimingRow[];
  more: { pre_incorporation: number; before_hst: number; eligible: number; undated: number };
  note: string;
}

export interface Check {
  code: string;
  severity: "bad" | "check";
  message: string;
  ids: string[];
}

export type Convention = Spend["convention"];

const LIST = 200;

function bounds(input: Range): { from?: string; to?: string } {
  return { ...(input.from ? { from: input.from } : {}), ...(input.to ? { to: input.to } : {}) };
}

/** `YYYY-MM-DD` in range, inclusive. Undated lines are not in range. */
export function inRange(date: string | undefined, from?: string, to?: string): "in" | "out" | "undated" {
  if (!date) return "undated";
  if (from && date < from) return "out";
  if (to && date > to) return "out";
  return "in";
}

/**
 * Which sign spending has. Needs a clear majority of purchase-like lines,
 * at least three, 70% on one side. Deposits and header-like lines do not vote.
 */
export function conventionOf(charges: Charge[]): Convention {
  const vote = charges.filter((c) => !c.header && !c.deposit && c.cents !== undefined && c.cents !== 0);
  if (vote.length < 3) return "unknown";
  const pos = vote.filter((c) => (c.cents ?? 0) > 0).length;
  const top = Math.max(pos, vote.length - pos);
  if (top / vote.length < 0.7) return "unknown";
  return pos > vote.length - pos ? "expenses_positive" : "expenses_negative";
}

/** Cents of money going out, or undefined when the line is not spending (a deposit, a header, no amount, or the wrong sign). */
export function moneyOut(c: Charge, convention: Convention): number | undefined {
  if (c.header || c.deposit || c.cents === undefined || c.cents === 0) return undefined;
  if (convention === "unknown") return Math.abs(c.cents);
  const spent = convention === "expenses_positive" ? c.cents : -c.cents;
  return spent > 0 ? spent : undefined;
}

function wrongSign(c: Charge, convention: Convention): boolean {
  if (c.header || c.cents === undefined || c.cents === 0 || convention === "unknown") return false;
  if (c.deposit) {
    const inn = convention === "expenses_positive" ? -c.cents : c.cents;
    return inn <= 0;
  }
  return moneyOut(c, convention) === undefined;
}

function capIds(ids: string[], limit: number): { ids: string[]; more: number } {
  return { ids: ids.slice(0, limit), more: Math.max(0, ids.length - limit) };
}

function side(charges: Charge[], convention: Convention, limit: number): Side {
  const spent = charges.reduce((sum, c) => sum + (moneyOut(c, convention) ?? 0), 0);
  const ids = capIds(charges.map((c) => c.id), limit);
  return { count: charges.length, spent: dollarsOf(spent), ...ids };
}

const real = (c: Charge) => !c.header;

export function spend(books: Books, input: Range = {}): Spend {
  const convention = conventionOf(books.charges);
  const range = bounds(input);
  const excluded = { headers: 0, undated: 0, out_of_range: 0, sign: 0, no_amount: 0 };
  const groups = new Map<string, { cents: number; count: number }>();
  for (const c of books.charges) {
    if (c.header) {
      excluded.headers += 1;
      continue;
    }
    const where = inRange(c.date, range.from, range.to);
    if (where === "undated") {
      excluded.undated += 1;
      continue;
    }
    if (where === "out") {
      excluded.out_of_range += 1;
      continue;
    }
    if (c.amountUnreadable || c.cents === undefined || c.cents === 0) {
      excluded.no_amount += 1;
      continue;
    }
    // A deposit in the expected direction is not spending and not an anomaly.
    if (c.deposit && !wrongSign(c, convention)) continue;
    const out = moneyOut(c, convention);
    if (out === undefined) {
      excluded.sign += 1;
      continue;
    }
    const key = input.by === "category" ? (c.category ?? "Uncategorised") : c.merchant;
    const g = groups.get(key) ?? { cents: 0, count: 0 };
    g.cents += out;
    g.count += 1;
    groups.set(key, g);
  }
  const rows = [...groups.entries()]
    .map(([key, g]) => ({ key, spent: dollarsOf(g.cents), count: g.count }))
    .sort((a, b) => b.spent - a.spent || (a.key < b.key ? -1 : 1));
  const total = dollarsOf([...groups.values()].reduce((sum, g) => sum + g.cents, 0));
  const noAmount = books.charges.length > 0 && books.survey.charges.missing.includes("amount");
  return {
    charges: books.charges.length,
    statements: books.statements.length,
    ...range,
    by: input.by === "category" ? "category" : "merchant",
    convention,
    rows,
    total,
    excluded,
    ...(noAmount ? { problem: "No charge has an amount. Looked for amount, total, amt, value, debit and credit." } : {}),
  };
}

export function split(books: Books, input: Range = {}): Split {
  const convention = conventionOf(books.charges);
  const limit = input.limit ?? LIST;
  const byId = new Map(books.statements.map((s) => [s.id, s]));
  const company: Charge[] = [];
  const owner: Charge[] = [];
  const ambiguous: Split["ambiguous"]["items"] = [];
  let ambiguousSpent = 0;
  for (const c of books.charges) {
    if (!real(c)) continue;
    const where = inRange(c.date, input.from, input.to);
    if (where !== "in") continue;
    const statement = c.statementId ? byId.get(c.statementId) : undefined;
    const out = moneyOut(c, convention) ?? 0;
    if (!c.statementId || !statement) {
      ambiguous.push({ id: c.id, merchant: c.merchant, ...(c.date ? { date: c.date } : {}), ...(c.amount !== undefined ? { amount: c.amount } : {}), reason: c.danglingStatement ? "statement_missing" : "no_statement" });
      ambiguousSpent += out;
    } else if (statement.paidBy === "unknown") {
      ambiguous.push({ id: c.id, merchant: c.merchant, ...(c.date ? { date: c.date } : {}), ...(c.amount !== undefined ? { amount: c.amount } : {}), reason: "paid_by" });
      ambiguousSpent += out;
    } else if (statement.paidBy === "company") company.push(c);
    else owner.push(c);
  }
  return {
    charges: books.charges.length,
    company: side(company, convention, limit),
    owner: side(owner, convention, limit),
    ambiguous: {
      count: ambiguous.length,
      spent: dollarsOf(ambiguousSpent),
      items: ambiguous.slice(0, limit),
      more: Math.max(0, ambiguous.length - limit),
    },
  };
}

function timingRow(c: Charge): TimingRow {
  return { id: c.id, ...(c.date ? { date: c.date } : {}), merchant: c.merchant, ...(c.amount !== undefined ? { amount: c.amount } : {}), ...(c.statementId ? { statementId: c.statementId } : {}) };
}

export function timing(books: Books, input: Range = {}): Timing {
  const settings = books.settings;
  if (!settings) {
    throw new Refused({
      code: "books-query.settings",
      message: "No books.settings item is on the map, so incorporated_on and hst_registered_on cannot be read. This plugin does not define those types.",
      by,
    });
  }
  if (!settings.incorporatedOn && !settings.hstRegisteredOn) {
    const keys = books.survey.settings.keys.join(", ") || "none";
    throw new Refused({
      code: "books-query.settings",
      message: `The settings item ${settings.id} has neither incorporated_on nor hst_registered_on. Keys on it: ${keys}. Looked for incorporated_on (also incorporated, incorporation_date, incorporated_date) and hst_registered_on (also hst_registered, hst_registration_date, hst_registration).`,
      by,
    });
  }
  const missing = [!settings.incorporatedOn ? "incorporated_on" : "", !settings.hstRegisteredOn ? "hst_registered_on" : ""].filter(Boolean);
  const limit = input.limit ?? LIST;
  const pre: TimingRow[] = [];
  const before: TimingRow[] = [];
  const eligible: TimingRow[] = [];
  const undated: TimingRow[] = [];
  for (const c of books.charges) {
    if (!real(c)) continue;
    if (inRange(c.date, input.from, input.to) !== "in") continue;
    const row = timingRow(c);
    if (!c.date) {
      undated.push(row);
      continue;
    }
    if (settings.incorporatedOn && c.date < settings.incorporatedOn) pre.push(row);
    if (settings.hstRegisteredOn && c.date < settings.hstRegisteredOn) before.push(row);
    else if (settings.hstRegisteredOn) eligible.push(row);
  }
  const take = (rows: TimingRow[]) => ({ rows: rows.slice(0, limit), more: Math.max(0, rows.length - limit) });
  const a = take(pre);
  const b = take(before);
  const e = take(eligible);
  const u = take(undated);
  return {
    ...(settings.incorporatedOn ? { incorporated_on: settings.incorporatedOn } : {}),
    ...(settings.hstRegisteredOn ? { hst_registered_on: settings.hstRegisteredOn } : {}),
    ...(settings.yearEnd ? { year_end: settings.yearEnd } : {}),
    missing,
    pre_incorporation: a.rows,
    before_hst: b.rows,
    eligible: e.rows,
    undated: u.rows,
    more: { pre_incorporation: a.more, before_hst: b.more, eligible: e.more, undated: u.more },
    note: "A charge before incorporation is also before HST registration when registration is later. Eligible means on or after hst_registered_on: it may be an input tax credit. The tax is not calculated.",
  };
}

export interface Unreviewed {
  count: number;
  charges: TimingRow[];
  more: number;
}

export function unreviewed(books: Books, input: Range = {}): Unreviewed {
  const rows = books.charges.filter((c) => real(c) && c.review === "new" && inRange(c.date, input.from, input.to) === "in").map(timingRow);
  const limit = input.limit ?? LIST;
  return { count: rows.length, charges: rows.slice(0, limit), more: Math.max(0, rows.length - limit) };
}

export interface Jump {
  from: string;
  to: string;
  before: number;
  after: number;
  delta: number;
  pct: number;
}

export interface Subscription {
  merchant: string;
  months: string[];
  typical: number;
  last: number;
  count: number;
  jumps: Jump[];
}

export function recurring(books: Books, input: Range = {}): { subscriptions: Subscription[] } {
  const convention = conventionOf(books.charges);
  const byMerchant = new Map<string, Map<string, { cents: number; count: number }>>();
  for (const c of books.charges) {
    if (!real(c) || !c.date || inRange(c.date, input.from, input.to) !== "in") continue;
    const out = moneyOut(c, convention);
    if (out === undefined) continue;
    const month = c.date.slice(0, 7);
    const months = byMerchant.get(c.merchant) ?? new Map();
    const g = months.get(month) ?? { cents: 0, count: 0 };
    g.cents += out;
    g.count += 1;
    months.set(month, g);
    byMerchant.set(c.merchant, months);
  }
  const subscriptions: Subscription[] = [];
  for (const [merchant, months] of byMerchant) {
    const keys = [...months.keys()].sort();
    if (keys.length < 3) continue;
    const index = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
    const gaps = keys.slice(1).map((ym, i) => index(ym) - index(keys[i]!));
    const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length;
    if (!(avg <= 1.5 && gaps.every((g) => g <= 3))) continue;
    const totals = keys.map((ym) => months.get(ym)!.cents);
    const jumps: Jump[] = [];
    for (let i = 1; i < keys.length; i++) {
      if (gaps[i - 1] !== 1) continue;
      const before = totals[i - 1]!;
      const after = totals[i]!;
      const delta = after - before;
      if (before > 0 && Math.abs(delta) >= 100 && Math.abs(delta) / before >= 0.1) {
        jumps.push({ from: keys[i - 1]!, to: keys[i]!, before: dollarsOf(before), after: dollarsOf(after), delta: dollarsOf(delta), pct: Math.round((delta / before) * 10000) / 10000 });
      }
    }
    const sorted = [...totals].sort((a, b) => a - b);
    const mid = sorted[Math.floor(sorted.length / 2)]!;
    subscriptions.push({ merchant, months: keys, typical: dollarsOf(mid), last: dollarsOf(totals[totals.length - 1]!), count: totals.reduce((s, _c, i) => s + months.get(keys[i]!)!.count, 0), jumps });
  }
  subscriptions.sort((a, b) => b.jumps.length - a.jumps.length || (a.merchant < b.merchant ? -1 : 1));
  return { subscriptions };
}

function dated(c: Charge): string {
  return c.date ?? "no date";
}

export function quality(books: Books, input: Range = {}): { checks: Check[] } {
  const convention = conventionOf(books.charges);
  const checks: Check[] = [];
  const considered = books.charges.filter((c) => inRange(c.date, input.from, input.to) !== "out");
  if (convention === "unknown") {
    const signs = new Set(considered.filter((c) => !c.header && c.cents).map((c) => (c.cents ?? 0) > 0));
    if (signs.size > 1) checks.push({ code: "sign.mixed", severity: "check", message: "Purchase amounts do not share one sign, so a total would mix money in and money out.", ids: [] });
  }
  for (const c of considered) {
    if (c.header) {
      checks.push({
        code: c.header === "rate" ? "header.rate" : "header.columns",
        severity: "check",
        message: `${c.rawMerchant || c.merchant} looks like a ${c.header === "rate" ? "rate" : "column heading"} stored as a charge.`,
        ids: [c.id],
      });
      continue;
    }
    if (!c.date && !c.dateUnreadable) checks.push({ code: "date.missing", severity: "check", message: `${c.merchant} has no date.`, ids: [c.id] });
    if (c.dateUnreadable) checks.push({ code: "date.unreadable", severity: "check", message: `${c.merchant} has a date that is not a calendar day this plugin can read.`, ids: [c.id] });
    if (c.amountUnreadable) checks.push({ code: "amount.unreadable", severity: "bad", message: `${c.merchant} has an amount that is not a number.`, ids: [c.id] });
    else if (c.cents === 0) checks.push({ code: "amount.zero", severity: "check", message: `${c.merchant} on ${dated(c)} is $0.00.`, ids: [c.id] });
    else if (wrongSign(c, convention)) {
      const deposit = c.deposit;
      checks.push({
        code: deposit ? "sign.deposit" : "sign.spend",
        severity: "bad",
        message: deposit
          ? `${c.merchant} on ${dated(c)} looks like money in but has the same sign as spending (${formatMoney(c.amount ?? 0)}).`
          : `${c.merchant} on ${dated(c)} looks like spending but has the opposite sign (${formatMoney(c.amount ?? 0)}).`,
        ids: [c.id],
      });
    }
    if (c.danglingStatement) checks.push({ code: "statement.missing", severity: "check", message: `${c.merchant} names a statement that is not on the map.`, ids: [c.id] });
  }
  const dupes = new Map<string, Charge[]>();
  for (const c of considered) {
    if (c.header || !c.date || c.cents === undefined) continue;
    const key = `${c.date}|${c.merchant}|${Math.abs(c.cents)}`;
    dupes.set(key, [...(dupes.get(key) ?? []), c]);
  }
  for (const group of dupes.values()) {
    if (group.length < 2) continue;
    const one = group[0]!;
    checks.push({
      code: "duplicate.possible",
      severity: "check",
      message: `${group.length} charges for ${one.merchant} on ${one.date} are ${formatMoney(Math.abs(one.amount ?? 0))} each.`,
      ids: group.map((c) => c.id).sort(),
    });
  }
  if (books.settingsIds.length > 1) {
    checks.push({ code: "settings.many", severity: "check", message: `${books.settingsIds.length} books.settings items are on the map. The one with the most dates is used.`, ids: books.settingsIds });
  }
  if (books.settings?.yearEndRaw) {
    checks.push({ code: "settings.year_end", severity: "check", message: `year_end ${JSON.stringify(books.settings.yearEndRaw)} is not a real MM-DD.`, ids: [books.settings.id] });
  }
  checks.push(...coverage(books.statements), ...filenames(books.statements));
  checks.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.message < b.message ? -1 : 1));
  return { checks };
}

function coverage(statements: Statement[]): Check[] {
  const out: Check[] = [];
  const groups = new Map<string, Statement[]>();
  for (const s of statements) {
    if (!s.start && !s.end) {
      out.push({ code: "coverage.no_period", severity: "check", message: `${s.key} has no period that can be read.`, ids: [s.id] });
      continue;
    }
    groups.set(s.key, [...(groups.get(s.key) ?? []), s]);
  }
  for (const [key, list] of groups) {
    const ordered = [...list].filter((s) => s.start && s.end).sort((a, b) => (a.start! < b.start! ? -1 : 1));
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1]!;
      const next = ordered[i]!;
      if (next.start! > addDays(prev.end!, 1)) {
        out.push({ code: "coverage.gap", severity: "check", message: `${key} has no statement from ${addDays(prev.end!, 1)} to ${addDays(next.start!, -1)}.`, ids: [prev.id, next.id] });
      } else if (next.start! <= prev.end!) {
        out.push({ code: "coverage.overlap", severity: "check", message: `${key} has overlapping statements ${prev.start} to ${prev.end} and ${next.start} to ${next.end}.`, ids: [prev.id, next.id] });
      }
    }
  }
  return out;
}

function filenames(statements: Statement[]): Check[] {
  const out: Check[] = [];
  for (const s of statements) {
    if (!s.filename || !s.filenameMonths.length || (!s.start && !s.end)) continue;
    const covered = new Set(monthsBetween(s.start, s.end));
    if (s.filenameMonths.some((m) => covered.has(m))) continue;
    out.push({
      code: "filename.period",
      severity: "check",
      message: `${s.filename} does not fall in the statement period ${s.start ?? "?"} to ${s.end ?? "?"}.`,
      ids: [s.id],
    });
  }
  return out;
}

export function seen(books: Books): Books["survey"] & { settings_ids: string[] } {
  return { ...books.survey, settings_ids: books.settingsIds };
}

export const QUESTIONS = ["spend", "split", "timing", "unreviewed", "recurring", "quality", "seen"] as const;
export type Question = (typeof QUESTIONS)[number];

export interface AskInput extends Range, NormaliseOpts {}

/** One question. `timing` throws `Refused` when the company dates cannot be read. */
export function ask(books: Books, question: Question, input: AskInput = {}): Json {
  switch (question) {
    case "spend":
      return spend(books, input) as unknown as Json;
    case "split":
      return split(books, input) as unknown as Json;
    case "timing":
      return timing(books, input) as unknown as Json;
    case "unreviewed":
      return unreviewed(books, input) as unknown as Json;
    case "recurring":
      return recurring(books, input) as unknown as Json;
    case "quality":
      return quality(books, input) as unknown as Json;
    case "seen":
      return seen(books) as unknown as Json;
  }
}

/** Every question. A timing refusal is `{ error, code }` so the others still answer. */
export function askAll(books: Books, input: AskInput = {}): Json {
  const out: Record<string, Json> = {};
  for (const question of QUESTIONS) {
    try {
      out[question] = ask(books, question, input);
    } catch (e) {
      if (e instanceof Refused) out[question] = { error: e.refusal.message, code: e.refusal.code };
      else throw e;
    }
  }
  return out;
}

/** The dates a caller passed, checked here so the plugin and the command agree. */
export function cleanRange(input: Json): AskInput {
  const src = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const from = cleanDay(src.from, "from");
  const to = cleanDay(src.to, "to");
  if (from && to && from > to) {
    throw new Refused({ code: "books-query.range", message: "from is after to. Give a from on or before to.", by });
  }
  const byField = src.by === undefined ? undefined : src.by === "merchant" || src.by === "category" ? src.by : undefined;
  if (src.by !== undefined && !byField) {
    throw new Refused({ code: "books-query.input", message: "by is merchant or category.", by });
  }
  let limit: number | undefined;
  if (src.limit !== undefined) {
    if (typeof src.limit !== "number" || !Number.isInteger(src.limit) || src.limit < 1) {
      throw new Refused({ code: "books-query.input", message: "limit is a whole number, at least 1.", by });
    }
    limit = Math.min(src.limit, LIST);
  }
  let aliases: Record<string, string> | undefined;
  if (src.aliases !== undefined) {
    if (!src.aliases || typeof src.aliases !== "object" || Array.isArray(src.aliases)) {
      throw new Refused({ code: "books-query.input", message: "aliases is an object of names to the words to show.", by });
    }
    aliases = {};
    for (const [key, value] of Object.entries(src.aliases)) {
      if (typeof value !== "string" || !value.trim()) throw new Refused({ code: "books-query.input", message: `aliases.${key} is the words to show for that name.`, by });
      aliases[key] = value.trim();
    }
  }
  let strip: string[] | undefined;
  if (src.strip !== undefined) {
    if (!Array.isArray(src.strip) || src.strip.some((s) => typeof s !== "string")) {
      throw new Refused({ code: "books-query.input", message: "strip is a list of regular expression sources.", by });
    }
    strip = src.strip.filter((s): s is string => typeof s === "string");
  }
  return { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(byField ? { by: byField } : {}), ...(limit ? { limit } : {}), ...(aliases ? { aliases } : {}), ...(strip ? { strip } : {}) };
}

function cleanDay(v: unknown, name: string): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new Refused({ code: "books-query.input", message: `${name} is a calendar day, such as 2024-01-31.`, by });
  const day = dayOf(v);
  if (!day) throw new Refused({ code: "books-query.input", message: `${name} is a calendar day, such as 2024-01-31. ${JSON.stringify(v)} is not one.`, by });
  return day;
}

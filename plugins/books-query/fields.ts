/**
 * Tolerant reading of books fields. The books plugin is not in this
 * repository, and the names on a live map are not a contract, so each fact
 * is taken from the first field that is present under any of its known names.
 * Names are compared with case, underscores and hyphens ignored.
 */
import type { Json } from "../../spec/common.ts";
import { Refused } from "../../spec/common.ts";

const by = { plugin: "books-query" };

/** A date on a charge. `date` first. */
export const DATE_FIELDS = ["date", "posted_on", "posted", "transaction_date", "trans_date", "txn_date"] as const;
/** Who was paid, or the bank's description of the line. `title` is last: it is every item's name. */
export const MERCHANT_FIELDS = ["merchant", "description", "desc", "payee", "memo", "details", "narrative", "name", "title"] as const;
/** The amount as stored. A string such as `($12.50)` is accepted. */
export const AMOUNT_FIELDS = ["amount", "total", "amt", "value"] as const;
/** Money out, when the line has no single amount. */
export const DEBIT_FIELDS = ["debit", "withdrawal", "spent"] as const;
/** Money in, subtracted from the debit when the line has no single amount. */
export const CREDIT_FIELDS = ["credit", "deposit_amount"] as const;
/** The statement a charge belongs to, when it is a field rather than a link. */
export const STATEMENT_FIELDS = ["statement", "statement_id", "on_statement"] as const;
/** `new` is still to review; `none` is reviewed. */
export const REVIEW_FIELDS = ["review", "reviewed"] as const;
/** A category, when the line has one. Absent, spend by category says Uncategorised. */
export const CATEGORY_FIELDS = ["category", "gl", "account_category", "class", "bucket"] as const;

export const ACCOUNT_FIELDS = ["account", "account_name", "account_number"] as const;
export const ISSUER_FIELDS = ["issuer", "bank", "institution", "card"] as const;
export const PERIOD_FIELDS = ["period", "statement_period"] as const;
export const PERIOD_START_FIELDS = ["period_start", "start_date", "opening_date", "start"] as const;
export const PERIOD_END_FIELDS = ["period_end", "end_date", "closing_date", "end"] as const;
export const FILENAME_FIELDS = ["filename", "file_name", "source_file", "file"] as const;
/** `owner` (or personal) and `company`. Anything else is unclear. */
export const PAID_BY_FIELDS = ["paid_by", "payer", "whose"] as const;

export const INCORPORATED_FIELDS = ["incorporated_on", "incorporated", "incorporation_date", "incorporated_date"] as const;
export const HST_FIELDS = ["hst_registered_on", "hst_registered", "hst_registration_date", "hst_registration"] as const;
export const YEAR_END_FIELDS = ["year_end", "fiscal_year_end", "year_end_mmdd"] as const;

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The first present value under any of `names`. Empty strings are skipped; zero is kept. */
export function pick(fields: Record<string, Json>, names: readonly string[]): { key?: string; value?: Json } {
  const have = new Map<string, { key: string; value: Json }>();
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined || value === "") continue;
    const name = fold(key);
    if (!have.has(name)) have.set(name, { key, value });
  }
  for (const name of names) {
    const got = have.get(fold(name));
    if (got) return got;
  }
  return {};
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

/** A calendar day `YYYY-MM-DD`, or undefined. Numeric `MM/DD` dates are left unread: the order is not known. */
export function dayOf(v: Json | undefined): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim();
  const iso = /^(\d{4})[-/](\d{2})[-/](\d{2})\b/.exec(s) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (iso) return calendar(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dmy = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(s);
  if (dmy && MONTHS[dmy[2]!.toLowerCase()]) return calendar(Number(dmy[3]), MONTHS[dmy[2]!.toLowerCase()]!, Number(dmy[1]));
  const mdy = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (mdy && MONTHS[mdy[1]!.toLowerCase()]) return calendar(Number(mdy[3]), MONTHS[mdy[1]!.toLowerCase()]!, Number(mdy[2]));
  return undefined;
}

function calendar(year: number, month: number, day: number): string | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1000 || year > 9999) return undefined;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return undefined;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** `iso` shifted by `n` days. */
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
}

/** A number of dollars. Parentheses and a leading minus are negative. `$` and thousands separators are ignored. */
export function parseMoney(v: Json | undefined): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v !== "string") return undefined;
  let s = v.trim();
  if (!s) return undefined;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1).trim();
  }
  if (s.startsWith("-")) {
    neg = !neg;
    s = s.slice(1);
  } else if (s.startsWith("+")) s = s.slice(1);
  s = s.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return undefined;
  const n = Number(s);
  return neg ? -n : n;
}

/** Dollars to integer cents, so totals do not drift. */
export const centsOf = (n: number): number => Math.round(n * 100);
export const dollarsOf = (cents: number): number => cents / 100;

/** `$12.50` or `-$15.00`. */
export function formatMoney(n: number): string {
  const sign = n < 0 ? "-" : "";
  const cents = Math.round(Math.abs(n) * 100);
  return `${sign}$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

export interface NormaliseOpts {
  /** A raw or cleaned name, in any case, shown as the given words. */
  aliases?: Record<string, string>;
  /** Extra patterns to remove, as regular expression source. A pattern that does not compile is refused. */
  strip?: string[];
}

const PREFIXES = [
  /^(?:POS|PURCHASE|DEBIT CARD|DEBIT|VISA|MASTERCARD|MASTER CARD|CHECKCARD|CHECK CARD|ACH|WEB|RECURRING PAYMENT|RECURRING|PREAUTHORIZED|PRE-AUTHORIZED|PRE AUTH)\b[\s*]*/i,
  /^(?:SQ|TST|SP|PP)\s*\*\s*/i,
  /^PAYPAL\s*\*\s*/i,
  /^AMZN(?:\s+MKTP)?\s*\*?\s*/i,
];

const PLACES = new Set([
  "ON", "BC", "AB", "QC", "NS", "NB", "MB", "SK", "PE", "NL", "NT", "NU", "YT", "CA", "US", "USA", "CANADA",
  "TORONTO", "MONTREAL", "VANCOUVER", "CALGARY", "OTTAWA", "EDMONTON", "WINNIPEG", "QUEBEC", "HALIFAX", "VICTORIA",
  "MISSISSAUGA", "BRAMPTON", "HAMILTON", "SURREY", "LAVAL", "LONDON", "MARKHAM", "VAUGHAN", "GATINEAU", "SASKATOON",
  "BURNABY", "REGINA", "RICHMOND", "KELOWNA", "BARRIE", "OSHAWA", "SHERBROOKE", "GUELPH", "KINGSTON", "KITCHENER",
  "WATERLOO", "NEWYORK", "BROOKLYN", "CHICAGO", "HOUSTON", "SEATTLE", "BOSTON", "DALLAS", "AUSTIN", "DENVER",
  "ATLANTA", "MIAMI",
]);

/**
 * A bank descriptor turned into a merchant name: processor prefixes, a
 * trailing city and province, and store numbers go. `aliases` and `strip`
 * are the hooks a caller adds for names this list gets wrong.
 */
export function normaliseMerchant(raw: string, opts: NormaliseOpts = {}): string {
  const given = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!given) return "";
  const alias = aliasTable(opts.aliases);
  const exact = alias.get(given.toLowerCase());
  if (exact) return exact;
  let s = given;
  for (const source of opts.strip ?? []) {
    let re: RegExp;
    try {
      re = new RegExp(source, "gi");
    } catch (e) {
      throw new Refused({
        code: "books-query.strip",
        message: `The strip pattern ${JSON.stringify(source)} is not a regular expression (${(e as Error).message}).`,
        by,
      });
    }
    s = s.replace(re, " ");
  }
  for (let i = 0; i < 4; i++) {
    const next = PREFIXES.reduce((cur, re) => cur.replace(re, ""), s);
    if (next === s) break;
    s = next;
  }
  if (!s.trim() && /^AMZN/i.test(given)) return alias.get("amazon") ?? "Amazon";
  s = s.replace(/[*#]+/g, " ").replace(/[^\p{L}\p{N}&'. -]/gu, " ").replace(/\s+/g, " ").trim();
  let tokens = s.split(" ").filter(Boolean);
  for (let i = 0; i < 4 && tokens.length > 1; i++) {
    const last = tokens[tokens.length - 1]!.toUpperCase();
    const prev = tokens[tokens.length - 2]!.toUpperCase();
    if (/^[A-Z]\d[A-Z]$/.test(prev) && /^\d[A-Z]\d$/.test(last)) {
      tokens = tokens.slice(0, -2);
      continue;
    }
    if (PLACES.has(last) || /^#?\d{3,}$/.test(last) || /^\d{5}(?:-\d{4})?$/.test(last)) {
      tokens = tokens.slice(0, -1);
      continue;
    }
    break;
  }
  const cleaned = tokens.join(" ");
  const named = alias.get(cleaned.toLowerCase()) ?? alias.get(given.toLowerCase());
  if (named) return named;
  if (!cleaned) return titleCase(given.replace(/[*#]+/g, " ").replace(/\s+/g, " ").trim());
  return titleCase(cleaned);
}

function aliasTable(aliases: Record<string, string> | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(aliases ?? {})) {
    const name = value.trim();
    if (key.trim() && name) out.set(key.trim().toLowerCase(), name);
  }
  return out;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s'])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());
}

/** `owner` or `company`. Any other wording, including empty, is `unknown`. */
export function paidByOf(v: Json | undefined): "owner" | "company" | "unknown" {
  if (typeof v !== "string") return "unknown";
  const s = v.trim().toLowerCase();
  if (["owner", "personal", "person", "self", "individual"].includes(s) || /\b(personal|owner)\b/.test(s)) return "owner";
  if (["company", "business", "corp", "corporate", "firm"].includes(s) || /\b(company|business)\b/.test(s)) return "company";
  return "unknown";
}

/** `new` still needs a person. `none` (and a few synonyms) has been reviewed. */
export function reviewOf(v: Json | undefined): "new" | "none" | "unknown" {
  if (typeof v !== "string") return "unknown";
  const s = v.trim().toLowerCase();
  if (s === "new" || s === "unreviewed" || s === "todo") return "new";
  if (s === "none" || s === "reviewed" || s === "done" || s === "booked") return "none";
  return "unknown";
}

/** A year end `MM-DD`, or undefined when it is not a real day. `02-29` is kept. */
export function yearEndOf(v: Json | undefined): string | undefined {
  if (typeof v !== "string") return undefined;
  const m = /^(\d{2})-(\d{2})$/.exec(v.trim());
  if (!m) return undefined;
  return calendar(2024, Number(m[1]), Number(m[2])) ? `${m[1]}-${m[2]}` : undefined;
}

export interface Period {
  start?: string;
  end?: string;
}

/** A period written as `YYYY-MM-DD/YYYY-MM-DD`, `YYYY-MM`, or one day. */
export function periodOf(v: Json | undefined): Period {
  if (typeof v !== "string") return {};
  const raw = v.trim();
  const parts = raw.split(/\s*(?:\/|to|–|—)\s*/i);
  if (parts.length === 2) {
    const start = dayOf(parts[0] ?? "");
    const end = dayOf(parts[1] ?? "");
    if (start || end) return { ...(start ? { start } : {}), ...(end ? { end } : {}) };
  }
  const month = /^(\d{4})-(\d{2})$/.exec(raw);
  if (month) {
    const start = calendar(Number(month[1]), Number(month[2]), 1);
    if (!start) return {};
    const end = new Date(Date.UTC(Number(month[1]), Number(month[2]), 0)).toISOString().slice(0, 10);
    return { start, end };
  }
  const one = dayOf(raw);
  return one ? { start: one, end: one } : {};
}

const MONTH_WORD = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

/** `YYYY-MM` months named in a filename. */
export function filenameMonths(name: string): string[] {
  const out = new Set<string>();
  for (const m of name.matchAll(/(20\d{2})[-_. ]?(0[1-9]|1[0-2])(?!\d)/g)) out.add(`${m[1]}-${m[2]}`);
  const word = new RegExp(`\\b${MONTH_WORD}\\b[-_. ]*(20\\d{2})`, "gi");
  for (const m of name.matchAll(word)) {
    const month = MONTHS[m[1]!.toLowerCase()];
    if (month) out.add(`${m[2]}-${String(month).padStart(2, "0")}`);
  }
  const yearFirst = new RegExp(`(20\\d{2})[-_. ]*${MONTH_WORD}\\b`, "gi");
  for (const m of name.matchAll(yearFirst)) {
    const month = MONTHS[m[2]!.toLowerCase()];
    if (month) out.add(`${m[1]}-${String(month).padStart(2, "0")}`);
  }
  return [...out];
}

/** Every `YYYY-MM` from `start` through `end`, inclusive. */
export function monthsBetween(start: string | undefined, end: string | undefined): string[] {
  if (!start && !end) return [];
  const a = start ?? end!;
  const b = end ?? start!;
  let y = Number(a.slice(0, 4));
  let m = Number(a.slice(5, 7));
  const endY = Number(b.slice(0, 4));
  const endM = Number(b.slice(5, 7));
  const out: string[] = [];
  for (let guard = 0; guard < 240 && out.length < 240; guard++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (y === endY && m === endM) break;
    m += 1;
    if (m === 13) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

const RATE = /\b(interest rate|annual percentage|apr|per annum|p\.a\.)\b/i;
const HEADER_WORD = /^(date|posted|transaction|description|merchant|details|narrative|narration|amount|debit|credit|balance|type|reference)$/i;

/** A line that looks like a column heading or an interest rate kept as a payment. */
export function headerKind(raw: string, date: string | undefined): "rate" | "columns" | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  if (RATE.test(text) || (/\d+(?:\.\d+)?\s*%/.test(text) && /\b(interest|apr|rate|per annum|p\.a\.)\b/i.test(text))) return "rate";
  const parts = text.split(/\s+/);
  if (parts.length >= 2 && parts.every((p) => HEADER_WORD.test(p))) return "columns";
  if (!date && parts.length === 1 && HEADER_WORD.test(parts[0]!)) return "columns";
  return undefined;
}

const DEPOSIT = /\b(direct deposit|payroll deposit|deposit|refund|rebate|reimbursement|payment received|payment thank you|autopay|transfer in|interest earned|e-?transfer (from|received))\b/i;
const NOT_DEPOSIT = /\b(interest (charge|charged|rate)|service charge|fee|purchase)\b/i;

/** Money coming in, from the wording. A fee or an interest charge is not one. */
export function depositLike(raw: string): boolean {
  return DEPOSIT.test(raw) && !NOT_DEPOSIT.test(raw);
}

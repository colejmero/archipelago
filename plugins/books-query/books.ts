/**
 * Books rows as this plugin reads them. Field names are tried, not required:
 * a missing one is reported, and the row is still kept.
 */
import type { Json } from "../../spec/common.ts";
import {
  ACCOUNT_FIELDS,
  AMOUNT_FIELDS,
  CATEGORY_FIELDS,
  CREDIT_FIELDS,
  DATE_FIELDS,
  DEBIT_FIELDS,
  FILENAME_FIELDS,
  HST_FIELDS,
  INCORPORATED_FIELDS,
  ISSUER_FIELDS,
  MERCHANT_FIELDS,
  PAID_BY_FIELDS,
  PERIOD_END_FIELDS,
  PERIOD_FIELDS,
  PERIOD_START_FIELDS,
  REVIEW_FIELDS,
  STATEMENT_FIELDS,
  YEAR_END_FIELDS,
  centsOf,
  dayOf,
  depositLike,
  filenameMonths,
  headerKind,
  normaliseMerchant,
  paidByOf,
  parseMoney,
  periodOf,
  pick,
  reviewOf,
  yearEndOf,
  type NormaliseOpts,
  type Period,
} from "./fields.ts";

export const SETTINGS = "books.settings";
export const STATEMENT = "books.statement";
export const CHARGE = "books.charge";
/** How many rows one remote page holds. The same cap as the map's query tool. */
export const PAGE_MAX = 200;

export interface LinkRef {
  id: string;
  type: string;
  from: string;
  to: string;
}

/** One item as a page of the map returns it, plus the links at it when they were read. */
export interface RawItem {
  id: string;
  type: string;
  fields: Record<string, Json>;
  links?: LinkRef[];
}

export interface Charge {
  id: string;
  date?: string;
  /** The name after normalisation. */
  merchant: string;
  rawMerchant: string;
  /** Dollars, as stored. */
  amount?: number;
  /** Integer cents of `amount`. */
  cents?: number;
  statementId?: string;
  /** A statement field was set and matched nothing. */
  danglingStatement: boolean;
  review: "new" | "none" | "unknown";
  category?: string;
  header?: "rate" | "columns";
  deposit: boolean;
  /** The date field was present and not a date we can read. */
  dateUnreadable: boolean;
  amountUnreadable: boolean;
}

export interface Statement {
  id: string;
  title: string;
  account: string;
  issuer?: string;
  /** Issuer and account, the key coverage is grouped by. */
  key: string;
  start?: string;
  end?: string;
  filename?: string;
  filenameMonths: string[];
  paidBy: "owner" | "company" | "unknown";
  paidByRaw?: string;
}

export interface Settings {
  id: string;
  incorporatedOn?: string;
  hstRegisteredOn?: string;
  /** `MM-DD` when it is a real day. */
  yearEnd?: string;
  /** Set when a year-end field is present and not a real `MM-DD`. */
  yearEndRaw?: string;
}

export interface TypeSurvey {
  count: number;
  /** Field names present on at least one item, sorted. */
  keys: string[];
  /** Each fact, and the field names it was read from. */
  found: Record<string, string[]>;
  /** Facts no item had, when there is at least one item. */
  missing: string[];
}

export interface Books {
  charges: Charge[];
  statements: Statement[];
  /** The settings item with the most of the three dates. Absent when there is none. */
  settings?: Settings;
  settingsIds: string[];
  survey: { settings: TypeSurvey; statements: TypeSurvey; charges: TypeSurvey };
}

const text = (v: Json | undefined): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function amountOf(fields: Record<string, Json>): { amount?: number; unreadable: boolean } {
  const direct = pick(fields, AMOUNT_FIELDS);
  if (direct.value !== undefined) {
    const n = parseMoney(direct.value);
    return n === undefined ? { unreadable: true } : { amount: n, unreadable: false };
  }
  const debit = pick(fields, DEBIT_FIELDS);
  const credit = pick(fields, CREDIT_FIELDS);
  if (debit.value === undefined && credit.value === undefined) return { unreadable: false };
  const d = debit.value === undefined ? 0 : parseMoney(debit.value);
  const c = credit.value === undefined ? 0 : parseMoney(credit.value);
  if ((debit.value !== undefined && d === undefined) || (credit.value !== undefined && c === undefined)) return { unreadable: true };
  return { amount: (d ?? 0) - (c ?? 0), unreadable: false };
}

function dateField(fields: Record<string, Json>): { date?: string; unreadable: boolean } {
  const got = pick(fields, DATE_FIELDS);
  if (got.value === undefined) return { unreadable: false };
  const date = dayOf(got.value);
  return date ? { date, unreadable: false } : { unreadable: true };
}

function survey(items: RawItem[], roles: Record<string, readonly string[]>): TypeSurvey {
  const keys = new Set<string>();
  const found = new Map<string, Set<string>>();
  for (const role of Object.keys(roles)) found.set(role, new Set());
  for (const item of items) {
    for (const key of Object.keys(item.fields)) if (item.fields[key] !== null && item.fields[key] !== "") keys.add(key);
    for (const [role, names] of Object.entries(roles)) {
      const got = pick(item.fields, names);
      if (got.key) found.get(role)!.add(got.key);
    }
  }
  const foundOut: Record<string, string[]> = {};
  const missing: string[] = [];
  for (const [role, keysHit] of found) {
    if (keysHit.size) foundOut[role] = [...keysHit].sort();
    else if (items.length) missing.push(role);
  }
  return { count: items.length, keys: [...keys].sort(), found: foundOut, missing };
}

const SETTINGS_ROLES = { incorporated_on: INCORPORATED_FIELDS, hst_registered_on: HST_FIELDS, year_end: YEAR_END_FIELDS };
const STATEMENT_ROLES = {
  account: ACCOUNT_FIELDS,
  issuer: ISSUER_FIELDS,
  period: [...PERIOD_FIELDS, ...PERIOD_START_FIELDS, ...PERIOD_END_FIELDS],
  filename: FILENAME_FIELDS,
  paid_by: PAID_BY_FIELDS,
};
const CHARGE_ROLES = {
  date: DATE_FIELDS,
  merchant: MERCHANT_FIELDS,
  amount: [...AMOUNT_FIELDS, ...DEBIT_FIELDS, ...CREDIT_FIELDS],
  statement: STATEMENT_FIELDS,
  review: REVIEW_FIELDS,
  category: CATEGORY_FIELDS,
};

function readSettings(item: RawItem): Settings {
  const inc = pick(item.fields, INCORPORATED_FIELDS);
  const hst = pick(item.fields, HST_FIELDS);
  const year = pick(item.fields, YEAR_END_FIELDS);
  const yearEnd = yearEndOf(year.value);
  return {
    id: item.id,
    ...(dayOf(inc.value) ? { incorporatedOn: dayOf(inc.value) } : {}),
    ...(dayOf(hst.value) ? { hstRegisteredOn: dayOf(hst.value) } : {}),
    ...(yearEnd ? { yearEnd } : {}),
    ...(year.value !== undefined && !yearEnd ? { yearEndRaw: String(year.value) } : {}),
  };
}

function score(s: Settings): number {
  return (s.incorporatedOn ? 1 : 0) + (s.hstRegisteredOn ? 1 : 0) + (s.yearEnd ? 1 : 0);
}

function readStatement(item: RawItem): Statement {
  const title = text(item.fields.title) ?? item.id;
  const account = text(pick(item.fields, ACCOUNT_FIELDS).value) ?? title;
  const issuer = text(pick(item.fields, ISSUER_FIELDS).value);
  const period: Period = periodOf(pick(item.fields, PERIOD_FIELDS).value);
  const start = period.start ?? dayOf(pick(item.fields, PERIOD_START_FIELDS).value);
  const end = period.end ?? dayOf(pick(item.fields, PERIOD_END_FIELDS).value);
  const filename = text(pick(item.fields, FILENAME_FIELDS).value);
  const paid = pick(item.fields, PAID_BY_FIELDS);
  return {
    id: item.id,
    title,
    account,
    ...(issuer ? { issuer } : {}),
    key: [issuer, account].filter(Boolean).join(" · "),
    ...(start ? { start } : {}),
    ...(end ? { end } : {}),
    ...(filename ? { filename, filenameMonths: filenameMonths(filename) } : { filenameMonths: [] }),
    paidBy: paidByOf(paid.value),
    ...(typeof paid.value === "string" ? { paidByRaw: paid.value } : {}),
  };
}

function statementOf(item: RawItem, statements: Map<string, Statement>): { id?: string; dangling: boolean } {
  const field = pick(item.fields, STATEMENT_FIELDS).value;
  if (typeof field === "string") {
    if (statements.has(field)) return { id: field, dangling: false };
    const want = field.trim().toLowerCase();
    const byTitle = [...statements.values()].find((s) => s.title.toLowerCase() === want || s.account.toLowerCase() === want);
    if (byTitle) return { id: byTitle.id, dangling: false };
    return { dangling: true };
  }
  const ids = new Set(statements.keys());
  for (const link of item.links ?? []) {
    const other = link.from === item.id ? link.to : link.to === item.id ? link.from : undefined;
    if (other && ids.has(other)) return { id: other, dangling: false };
  }
  return { dangling: false };
}

/** Reads settings, statements and charges out of a flat list of items. */
export function interpret(items: RawItem[], opts: NormaliseOpts = {}): Books {
  const settingsItems = items.filter((i) => i.type === SETTINGS);
  const statementItems = items.filter((i) => i.type === STATEMENT);
  const chargeItems = items.filter((i) => i.type === CHARGE);
  const settingsAll = settingsItems.map(readSettings).sort((a, b) => score(b) - score(a) || (a.id < b.id ? -1 : 1));
  const statements = new Map(statementItems.map(readStatement).map((s) => [s.id, s]));
  const charges = chargeItems.map((item): Charge => {
    const dated = dateField(item.fields);
    const money = amountOf(item.fields);
    const rawMerchant = text(pick(item.fields, MERCHANT_FIELDS).value) ?? "";
    const merchant = normaliseMerchant(rawMerchant, opts) || "Unknown";
    const where = statementOf(item, statements);
    const category = text(pick(item.fields, CATEGORY_FIELDS).value);
    const header = headerKind(rawMerchant, dated.date);
    return {
      id: item.id,
      ...(dated.date ? { date: dated.date } : {}),
      merchant,
      rawMerchant,
      ...(money.amount !== undefined ? { amount: money.amount, cents: centsOf(money.amount) } : {}),
      ...(where.id ? { statementId: where.id } : {}),
      danglingStatement: where.dangling,
      review: reviewOf(pick(item.fields, REVIEW_FIELDS).value),
      ...(category ? { category } : {}),
      ...(header ? { header } : {}),
      deposit: !header && depositLike(rawMerchant),
      dateUnreadable: dated.unreadable,
      amountUnreadable: money.unreadable,
    };
  });
  return {
    charges,
    statements: [...statements.values()],
    ...(settingsAll[0] ? { settings: settingsAll[0] } : {}),
    settingsIds: settingsAll.map((s) => s.id),
    survey: {
      settings: survey(settingsItems, SETTINGS_ROLES),
      statements: survey(statementItems, STATEMENT_ROLES),
      charges: survey(chargeItems, CHARGE_ROLES),
    },
  };
}

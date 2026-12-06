/**
 * Paged reads of the books types. A charge's statement is a field when it
 * has one; otherwise the links at the charge are read, and a link whose
 * other end is a statement is kept. Reads stay bounded.
 */
import type { Id } from "../../spec/common.ts";
import type { GraphRead } from "../../spec/graph.ts";
import { LIMIT_MAX } from "../../spec/graph.ts";
import { CHARGE, PAGE_MAX, STATEMENT, SETTINGS, type LinkRef, type RawItem } from "./books.ts";

const TYPES = new Set([SETTINGS, STATEMENT, CHARGE]);

/** The books types this plugin will page. Anything else is refused by the action. */
export const pageTypes = (): string[] => [...TYPES];

export function knownType(type: string): boolean {
  return TYPES.has(type);
}

async function every(graph: GraphRead, type: string): Promise<RawItem[]> {
  const out: RawItem[] = [];
  let after: string | undefined;
  do {
    const page = await graph.of(type, { limit: LIMIT_MAX, ...(after ? { after } : {}) });
    for (const item of page.items) out.push({ id: item.id, type: item.type, fields: item.fields });
    after = page.next;
  } while (after);
  return out;
}

async function linksOf(graph: GraphRead, id: Id): Promise<LinkRef[]> {
  const out: LinkRef[] = [];
  let after: string | undefined;
  do {
    const page = await graph.links(id, { dir: "both" }, { limit: 50, ...(after ? { after } : {}) });
    for (const link of page.items) {
      out.push({ id: link.id, type: link.type, from: link.from, to: link.to });
      if (out.length >= 40) return out;
    }
    after = page.next;
  } while (after);
  return out;
}

async function mapPool<T, U>(items: T[], n: number, fn: (item: T) => Promise<U>): Promise<U[]> {
  const out: U[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Every settings item, statement and charge. Links are read only for a
 * charge whose statement field is missing or names nothing loaded here.
 */
export async function readAll(graph: GraphRead): Promise<RawItem[]> {
  const settings = await every(graph, SETTINGS);
  const statements = await every(graph, STATEMENT);
  const charges = await every(graph, CHARGE);
  const ids = new Set(statements.map((s) => s.id));
  const need = charges.filter((c) => {
    const field = c.fields.statement ?? c.fields.statement_id ?? c.fields.on_statement;
    return typeof field !== "string" || !ids.has(field);
  });
  const linked = await mapPool(need, 20, async (c) => ({ id: c.id, links: await linksOf(graph, c.id) }));
  const byId = new Map(linked.map((l) => [l.id, l.links]));
  return [...settings, ...statements, ...charges.map((c) => (byId.has(c.id) ? { ...c, links: byId.get(c.id) } : c))];
}

/** One page of one books type, at most {@link PAGE_MAX} rows, with links on charges that need them. */
export async function readPage(graph: GraphRead, type: string, limit: number, after?: string): Promise<{ items: RawItem[]; next?: string }> {
  const page = await graph.of(type, { limit: Math.max(1, Math.min(limit, PAGE_MAX)), ...(after ? { after } : {}) });
  let items: RawItem[] = page.items.map((item) => ({ id: item.id, type: item.type, fields: item.fields }));
  if (type === CHARGE && items.length) {
    const statements = await every(graph, STATEMENT);
    const ids = new Set(statements.map((s) => s.id));
    const need = items.filter((c) => {
      const field = c.fields.statement ?? c.fields.statement_id ?? c.fields.on_statement;
      return typeof field !== "string" || !ids.has(field);
    });
    const linked = await mapPool(need, 20, async (c) => ({ id: c.id, links: await linksOf(graph, c.id) }));
    const byId = new Map(linked.map((l) => [l.id, l.links]));
    items = items.map((c) => (byId.has(c.id) ? { ...c, links: byId.get(c.id) } : c));
  }
  return page.next ? { items, next: page.next } : { items };
}

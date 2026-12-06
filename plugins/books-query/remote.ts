/**
 * The same questions, asked of a hosted map over its MCP endpoint.
 *
 * The call is JSON-RPC on HTTP: initialize, then tools/call of `act` for
 * `books-query.page`. Each page holds at most 200 rows (the cap on the
 * map's own query tool, which has no cursor of its own). The cursor on
 * `books-query.page` is followed until it stops. Rows are read here and
 * answered by the same functions the plugin uses, so a hosted map that
 * has the plugin can be asked without writing to it.
 *
 * The token is sent as `Authorization: Bearer`. A redirect is refused, so
 * the token is not sent on to another address.
 */
import type { Json } from "../../spec/common.ts";
import { CHARGE, PAGE_MAX, STATEMENT, SETTINGS, type LinkRef, type RawItem } from "./books.ts";

export const DEFAULT_URL = "https://app.archipelago.tools/mcp";

export interface RemoteOptions {
  url: string;
  token: string;
  /** Page size asked of books-query.page. Default and maximum 200. */
  limit?: number;
  fetch?: typeof fetch;
}

interface Session {
  opts: Required<Pick<RemoteOptions, "url" | "token" | "limit">> & { fetch: typeof fetch };
  id?: string;
  n: number;
}

const TYPES = [SETTINGS, STATEMENT, CHARGE] as const;

/** The first JSON value in `text`, so a note after the answer is ignored. */
export function firstJson(text: string): Json {
  const start = text.search(/[{[]/);
  if (start < 0) throw new Error("The map did not answer with JSON.");
  const s = text.slice(start);
  let depth = 0;
  let str = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (str) {
      if (esc) {
        esc = false;
        continue;
      }
      if (c === "\\") {
        esc = true;
        continue;
      }
      if (c === '"') str = false;
      continue;
    }
    if (c === '"') {
      str = true;
      continue;
    }
    if (c === "{" || c === "[") depth += 1;
    else if (c === "}" || c === "]") {
      depth -= 1;
      if (depth === 0) return JSON.parse(s.slice(0, i + 1)) as Json;
    }
  }
  throw new Error("The map's JSON was cut off.");
}

function tokenProblem(token: string, url: string): string | undefined {
  if (!token.trim()) return "Set ARCHIPELAGO_TOKEN to a token for this map. It is not written into the command.";
  if (url.includes(token)) return "The address contains the token. Put the token only in ARCHIPELAGO_TOKEN.";
  return undefined;
}

async function post(session: Session, body: Json, sessionId?: string): Promise<{ status: number; session?: string; text: string }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    authorization: `Bearer ${session.opts.token}`,
  };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  let res: Response;
  try {
    res = await session.opts.fetch(session.opts.url, { method: "POST", headers, body: JSON.stringify(body), redirect: "error" });
  } catch (e) {
    const message = (e as Error).message ?? "";
    if (/redirect/i.test(message)) throw new Error("The map's address redirected. The token was not sent on.");
    throw new Error(`The map could not be reached (${message}).`);
  }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error(`The map refused the token (HTTP ${res.status}).`);
  if (res.status >= 400 && res.status !== 202) {
    let detail = "";
    try {
      const parsed = text ? firstJson(text) : undefined;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const err = (parsed as { error?: { message?: string } }).error;
        if (err?.message) detail = ` ${err.message}`;
      }
    } catch {
      detail = "";
    }
    throw new Error(`The map answered HTTP ${res.status}.${detail}`);
  }
  return { status: res.status, session: res.headers.get("mcp-session-id") ?? undefined, text };
}

async function open(opts: RemoteOptions): Promise<Session> {
  const url = opts.url.trim();
  const problem = tokenProblem(opts.token, url);
  if (problem) throw new Error(problem);
  const session: Session = {
    opts: { url, token: opts.token.trim(), limit: Math.max(1, Math.min(opts.limit ?? PAGE_MAX, PAGE_MAX)), fetch: opts.fetch ?? fetch },
    n: 1,
  };
  const init = await post(session, {
    jsonrpc: "2.0",
    id: session.n,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "books-query", version: "0.1.0" } },
  });
  session.n += 1;
  session.id = init.session;
  if (!session.id) throw new Error("The map did not start a session.");
  await post(session, { jsonrpc: "2.0", method: "notifications/initialized" }, session.id);
  return session;
}

function toolText(message: Json): { text: string; isError: boolean } {
  if (!message || typeof message !== "object" || Array.isArray(message)) throw new Error("The map's answer was not an object.");
  const result = (message as { result?: Json }).result;
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("The map's answer had no result.");
  const content = (result as { content?: Json }).content;
  const isError = (result as { isError?: Json }).isError === true;
  if (!Array.isArray(content) || !content[0] || typeof content[0] !== "object") throw new Error("The map's answer had no text.");
  const text = (content[0] as { text?: Json }).text;
  if (typeof text !== "string") throw new Error("The map's answer had no text.");
  return { text, isError };
}

async function act(session: Session, action: string, input: Json): Promise<Record<string, Json>> {
  session.n += 1;
  const res = await post(
    session,
    { jsonrpc: "2.0", id: session.n, method: "tools/call", params: { name: "act", arguments: { action, input, reason: "Read bookkeeping rows" } } },
    session.id,
  );
  const { text, isError } = toolText(firstJson(res.text));
  if (isError) throw new Error(text.split("\n")[0] || "The map refused the call.");
  const value = firstJson(text);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The map's answer was not an object.");
  const obj = value as Record<string, Json>;
  if (typeof obj.change === "string") throw new Error(`${action} wrote on the map (${obj.change}). This client only reads, so it stopped.`);
  const output = obj.output;
  if (!output || typeof output !== "object" || Array.isArray(output)) throw new Error("The map's answer had no output.");
  return output as Record<string, Json>;
}

function asRaw(value: Json): RawItem {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("A page row was not an item.");
  const item = value as Record<string, Json>;
  if (typeof item.id !== "string" || typeof item.type !== "string" || !item.fields || typeof item.fields !== "object" || Array.isArray(item.fields)) {
    throw new Error("A page row was missing its id, type or fields.");
  }
  const links = Array.isArray(item.links) ? item.links.flatMap(linkOf) : undefined;
  return { id: item.id, type: item.type, fields: item.fields as Record<string, Json>, ...(links?.length ? { links } : {}) };
}

function linkOf(value: Json): LinkRef[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const link = value as Record<string, Json>;
  if (typeof link.id !== "string" || typeof link.type !== "string" || typeof link.from !== "string" || typeof link.to !== "string") return [];
  return [{ id: link.id, type: link.type, from: link.from, to: link.to }];
}

/** Every books row on the map, one page of at most 200 at a time. */
export async function pullBooks(opts: RemoteOptions): Promise<RawItem[]> {
  const session = await open(opts);
  const items: RawItem[] = [];
  for (const type of TYPES) {
    let after: string | undefined;
    const seen = new Set<string>();
    for (let n = 0; n < 10000; n++) {
      const output = await act(session, "books-query.page", { type, limit: session.opts.limit, ...(after ? { after } : {}) });
      const page = output.items;
      if (!Array.isArray(page)) throw new Error(`books-query.page for ${type} did not return items.`);
      for (const row of page) items.push(asRaw(row));
      const next = typeof output.next === "string" ? output.next : undefined;
      if (!next) break;
      if (seen.has(next)) throw new Error(`books-query.page for ${type} repeated its cursor.`);
      seen.add(next);
      after = next;
    }
  }
  return items;
}

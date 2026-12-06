/**
 * Ask a hosted map the books questions.
 *
 *   ARCHIPELAGO_TOKEN=… node plugins/books-query/cli.ts spend --from 2024-01-01 --to 2024-03-31
 *   ARCHIPELAGO_URL defaults to https://app.archipelago.tools/mcp
 *
 * The token is read from the environment only. It is never printed.
 */
import { pathToFileURL } from "node:url";
import { Refused } from "../../spec/common.ts";
import type { Json } from "../../spec/common.ts";
import { interpret } from "./books.ts";
import { QUESTIONS, ask, askAll, cleanRange, type Question } from "./queries.ts";
import { DEFAULT_URL, pullBooks, type RemoteOptions } from "./remote.ts";

export interface Io {
  log: (line: string) => void;
  error: (line: string) => void;
}

const NAMES = new Set<string>(QUESTIONS);

export function parseArgs(argv: string[]): { question: Question | "all"; input: Json; limit?: number } {
  const [question, ...rest] = argv;
  if (!question || question === "-h" || question === "--help") {
    throw new Usage();
  }
  if (question !== "all" && !NAMES.has(question)) throw new Usage(`Unknown question ${question}.`);
  const input: Record<string, Json> = {};
  let limit: number | undefined;
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!;
    const value = rest[i + 1];
    const take = (name: string) => {
      if (value === undefined || value.startsWith("--")) throw new Usage(`${flag} needs a value.`);
      i += 1;
      return value;
    };
    if (flag === "--from") input.from = take(flag);
    else if (flag === "--to") input.to = take(flag);
    else if (flag === "--by") input.by = take(flag);
    else if (flag === "--limit") {
      const raw = take(flag);
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1) throw new Usage("--limit is a whole number, at least 1.");
      limit = n;
    } else throw new Usage(`Unknown option ${flag}.`);
  }
  return { question: question as Question | "all", input, ...(limit ? { limit } : {}) };
}

class Usage extends Error {}

export function usage(): string {
  return [
    "Usage: node plugins/books-query/cli.ts <question> [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--by merchant|category] [--limit n]",
    `Questions: ${QUESTIONS.join(", ")}, all`,
    "ARCHIPELAGO_TOKEN is required. ARCHIPELAGO_URL defaults to the hosted map.",
  ].join("\n");
}

/** Pulls every books row, then answers. Returns a process status. */
export async function main(argv: string[], env: NodeJS.ProcessEnv, io: Io, fetchImpl?: typeof fetch): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    io.error(e instanceof Usage && e.message ? `${e.message}\n${usage()}` : usage());
    return 2;
  }
  const url = env.ARCHIPELAGO_URL?.trim() || DEFAULT_URL;
  const token = env.ARCHIPELAGO_TOKEN ?? "";
  const opts: RemoteOptions = { url, token, ...(parsed.limit ? { limit: parsed.limit } : {}), ...(fetchImpl ? { fetch: fetchImpl } : {}) };
  try {
    const cleaned = cleanRange(parsed.input);
    const books = interpret(await pullBooks(opts), cleaned.aliases ? { aliases: cleaned.aliases } : {});
    const answer = parsed.question === "all" ? askAll(books, cleaned) : ask(books, parsed.question, cleaned);
    io.log(JSON.stringify(answer, null, 2));
    return 0;
  } catch (e) {
    const message = e instanceof Refused ? e.refusal.message : (e as Error).message ?? String(e);
    io.error(message);
    return 1;
  }
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) {
  main(process.argv.slice(2), process.env, { log: (l) => console.log(l), error: (l) => console.error(l) }).then(
    (code) => process.exit(code),
    (err) => {
      console.error((err as Error).message ?? String(err));
      process.exit(1);
    },
  );
}

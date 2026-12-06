/**
 * books-query, server side. Read-only questions over books.settings,
 * books.statement and books.charge. It does not define those types: the
 * books plugin does, and a map without it still answers from whatever
 * items of those types are already there.
 *
 * Nothing in an action calls write. A call returns an answer and leaves
 * no change set.
 *
 * Injects graph.read and action.register.
 */
import type { ActionRegister } from "../../spec/action.ts";
import type { Json } from "../../spec/common.ts";
import { Refused } from "../../spec/common.ts";
import type { GraphRead } from "../../spec/graph.ts";
import type { Context, Plugin } from "../../runtime/core.ts";
import { CHARGE, PAGE_MAX, STATEMENT, SETTINGS, interpret, type Books } from "./books.ts";
import { ask, askAll, cleanRange, type AskInput, type Question } from "./queries.ts";
import { knownType, pageTypes, readAll, readPage } from "./read.ts";

const by = { plugin: "books-query" };

const RANGE = {
  from: { type: "string", description: "First day, inclusive, YYYY-MM-DD." },
  to: { type: "string", description: "Last day, inclusive, YYYY-MM-DD." },
  limit: { type: "integer", description: "How many rows of a list to return, at most 200." },
} as const;

const NAMES = {
  aliases: { type: "object", additionalProperties: { type: "string" }, description: "A bank descriptor, or the cleaned name, shown as these words." },
  strip: { type: "array", items: { type: "string" }, description: "Regular expression sources removed from merchant names before the built-in cleaning." },
} as const;

const questions: { name: Question; title: string; doc: string; extra?: Record<string, Json> }[] = [
  {
    name: "spend",
    title: "Spend by merchant or category",
    doc: "Money going out in a date range, grouped by the cleaned merchant name or by category. Header-like lines and lines with the wrong sign are left out and counted. Writes nothing.",
    extra: { by: { type: "string", enum: ["merchant", "category"], description: "Group by merchant (default) or category." }, ...NAMES },
  },
  {
    name: "split",
    title: "Personal and company charges",
    doc: "Charges split by the statement's paid_by: owner (personal) or company. A charge with no statement, a missing statement, or any other paid_by is ambiguous. Writes nothing.",
  },
  {
    name: "timing",
    title: "Charges before incorporation and around HST registration",
    doc: "Charges dated before incorporated_on, before hst_registered_on, and on or after it (a possible input tax credit; the tax is not calculated). Refused when no settings item has either date. Writes nothing.",
  },
  {
    name: "unreviewed",
    title: "Charges still to review",
    doc: "Charges whose review is new. review none is reviewed. A missing review is not counted here. Writes nothing.",
  },
  {
    name: "recurring",
    title: "Repeating charges and price jumps",
    doc: "Merchants that show up in at least three months, about monthly, and a month whose total moved by 10% and at least $1.00 against the month before. Writes nothing.",
  },
  {
    name: "quality",
    title: "What looks wrong in the books",
    doc: "Sign anomalies, rate or heading lines stored as charges, statement gaps and overlaps, possible duplicates, and a filename whose month is outside the statement period. Writes nothing.",
  },
  {
    name: "seen",
    title: "Which books fields were found",
    doc: "For settings, statements and charges: how many, which field names are present, and which of the names this plugin looks for were found. Writes nothing.",
  },
];

const plugin: Plugin = {
  id: "books-query",
  about: "Answers questions about statements and charges without changing them.",
  category: "data",
  inject: ["graph.read", "action.register"],
  apply(ctx: Context) {
    const graph = ctx.get<GraphRead>("graph.read");
    const register = ctx.get<ActionRegister>("action.register");

    const load = async (input: Json): Promise<{ cleaned: AskInput; books: Books }> => {
      const cleaned = cleanRange(input);
      return { cleaned, books: interpret(await readAll(graph), cleaned) };
    };

    for (const q of questions) {
      register.register({
        name: `books-query.${q.name}`,
        title: q.title,
        doc: q.doc,
        input: { type: "object", properties: { ...RANGE, ...q.extra } },
        async run(input: Json) {
          const { cleaned, books } = await load(input);
          return ask(books, q.name, cleaned);
        },
      });
    }

    register.register({
      name: "books-query.all",
      title: "Every books question",
      doc: "Spend, the personal and company split, tax timing, unreviewed charges, repeating charges and the checks, in one answer. A missing settings item is an error on timing only. Writes nothing.",
      input: { type: "object", properties: { ...RANGE, by: { type: "string", enum: ["merchant", "category"] }, ...NAMES } },
      async run(input: Json) {
        const { cleaned, books } = await load(input);
        return askAll(books, cleaned);
      },
    });

    register.register({
      name: "books-query.page",
      title: "One page of books rows",
      doc: `Up to ${PAGE_MAX} items of ${SETTINGS}, ${STATEMENT} or ${CHARGE}, and a cursor for the next page. Charges include links when the statement is not a field. Writes nothing.`,
      input: {
        type: "object",
        properties: {
          type: { type: "string", enum: pageTypes(), description: "Which books type to read." },
          limit: { type: "integer", description: `How many, at most ${PAGE_MAX}. Default ${PAGE_MAX}.` },
          after: { type: "string", description: "The cursor from the previous page." },
        },
        required: ["type"],
      },
      async run(input: { type?: string; limit?: number; after?: string }) {
        const type = input.type ?? "";
        if (!knownType(type)) throw new Refused({ code: "books-query.type", message: `type is one of ${pageTypes().join(", ")}.`, by });
        if (input.limit !== undefined && (typeof input.limit !== "number" || !Number.isInteger(input.limit) || input.limit < 1)) {
          throw new Refused({ code: "books-query.input", message: "limit is a whole number, at least 1.", by });
        }
        const limit = Math.min(input.limit ?? PAGE_MAX, PAGE_MAX);
        const page = await readPage(graph, type, limit, typeof input.after === "string" ? input.after : undefined);
        return { type, limit, items: page.items, ...(page.next ? { next: page.next } : {}) } as unknown as Json;
      },
    });
  },
};

export default plugin;

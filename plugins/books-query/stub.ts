/**
 * Test-only stand-in for the books types, which this repository does not
 * contain. Load it in a test map so items.create can make the rows.
 * Do not load it on a map that already has the books plugin: the names
 * would be taken.
 *
 * The fields are the names books-query looks for, wider than any one live
 * map, so a test can write either the canonical name or an alias.
 */
import type { TypesDefine } from "../../spec/types.ts";
import type { Context, Plugin } from "../../runtime/core.ts";

const date = { kind: "date" as const };
const text = { kind: "text" as const };
const number = { kind: "number" as const };
const id = { kind: "id" as const };

const stub: Plugin = {
  id: "books-query-stub",
  about: "Test stand-in for the books types.",
  category: "kinds",
  inject: ["types.define"],
  apply(ctx: Context) {
    const types = ctx.get<TypesDefine>("types.define");
    types.flavour({
      name: "books.settings",
      base: "record",
      trial: false,
      doc: "Company dates, for tests.",
      fields: {
        incorporated_on: date,
        incorporated: date,
        incorporation_date: date,
        incorporated_date: date,
        hst_registered_on: date,
        hst_registered: date,
        hst_registration_date: date,
        hst_registration: date,
        year_end: text,
        fiscal_year_end: text,
        year_end_mmdd: text,
      },
    });
    types.flavour({
      name: "books.statement",
      base: "record",
      trial: false,
      doc: "One statement, for tests.",
      fields: {
        account: text,
        account_name: text,
        account_number: text,
        issuer: text,
        bank: text,
        institution: text,
        period: text,
        statement_period: text,
        period_start: date,
        start_date: date,
        opening_date: date,
        period_end: date,
        end_date: date,
        closing_date: date,
        filename: text,
        file_name: text,
        source_file: text,
        paid_by: text,
        payer: text,
      },
    });
    types.flavour({
      name: "books.charge",
      base: "record",
      trial: false,
      doc: "One charge, for tests.",
      fields: {
        date: date,
        posted_on: date,
        posted: date,
        transaction_date: date,
        trans_date: date,
        txn_date: date,
        merchant: text,
        description: text,
        payee: text,
        memo: text,
        details: text,
        narrative: text,
        amount: number,
        total: number,
        amt: number,
        debit: number,
        withdrawal: number,
        spent: number,
        credit: number,
        deposit_amount: number,
        statement: id,
        statement_id: id,
        on_statement: id,
        review: text,
        reviewed: text,
        category: text,
        gl: text,
        account_category: text,
        class: text,
        bucket: text,
      },
    });
    types.link({
      name: "books.on_statement",
      doc: "A charge on a statement, for tests.",
      from: ["record"],
      to: ["record"],
    });
  },
};

export default stub;

/**
 * books-query, page side. The Books view: spend, who paid, tax timing,
 * charges still to review, repeating charges, and what looks wrong.
 * It only calls the plugin's read actions. It never writes.
 *
 * Injects action.invoke and slot.fill.
 */
import type { ActionInvoke, Outcome } from "../../spec/action.ts";
import type { Json } from "../../spec/common.ts";
import type { SlotFill } from "../../spec/slot.ts";
import { addUi, Button, Foot, Notice, Page, Row, Status, Tabs, type Tone } from "../../sdk/ui.ts";
import { addStyle, html, useEffect, useState } from "../../sdk/page.ts";
import type { Context, Plugin } from "../../runtime/core.ts";
import { formatMoney } from "./fields.ts";

type Tab = "spend" | "paid" | "timing" | "review" | "repeating" | "checks";

interface SpendRow {
  key: string;
  spent: number;
  count: number;
}
interface SpendOut {
  charges: number;
  total: number;
  by: string;
  convention: string;
  rows: SpendRow[];
  problem?: string;
  excluded: { headers: number; undated: number; out_of_range: number; sign: number; no_amount: number };
}
interface Side {
  count: number;
  spent: number;
}
interface Ambiguous {
  id: string;
  merchant: string;
  date?: string;
  amount?: number;
  reason: string;
}
interface SplitOut {
  company: Side;
  owner: Side;
  ambiguous: { count: number; spent: number; items: Ambiguous[] };
}
interface TimingRow {
  id: string;
  date?: string;
  merchant: string;
  amount?: number;
}
interface TimingOut {
  incorporated_on?: string;
  hst_registered_on?: string;
  year_end?: string;
  missing: string[];
  pre_incorporation: TimingRow[];
  before_hst: TimingRow[];
  eligible: TimingRow[];
  undated: TimingRow[];
}
interface UnreviewedOut {
  count: number;
  charges: TimingRow[];
}
interface Jump {
  from: string;
  to: string;
  before: number;
  after: number;
}
interface Sub {
  merchant: string;
  months: string[];
  typical: number;
  last: number;
  jumps: Jump[];
}
interface Check {
  code: string;
  severity: "bad" | "check";
  message: string;
  ids: string[];
}
interface Loaded {
  spend?: SpendOut;
  split?: SplitOut;
  timing?: TimingOut;
  timingError?: string;
  review?: UnreviewedOut;
  repeating?: { subscriptions: Sub[] };
  checks?: { checks: Check[] };
  error?: string;
}

const ACTIONS: Record<string, string> = {
  spend: "books-query.spend",
  split: "books-query.split",
  timing: "books-query.timing",
  review: "books-query.unreviewed",
  repeating: "books-query.recurring",
  checks: "books-query.quality",
};

const plugin: Plugin = {
  id: "books-query",
  about: "Shows spend, who paid, tax timing and what looks wrong.",
  category: "data",
  inject: ["action.invoke", "slot.fill"],
  apply(ctx: Context) {
    const invoke = ctx.get<ActionInvoke>("action.invoke");
    addStyle(ctx, `
      .books-query h2 { font-size:calc(var(--text-l) + 6px); letter-spacing:-0.015em; font-weight:var(--bold); margin:var(--space-3) 0 var(--space-2); }
      .books-query-lead { color:var(--dim); margin:0 0 var(--space-5); max-width:65ch; line-height:var(--leading); }
      .books-query-dates { margin:0 0 var(--space-4); }
    `);
    addUi(ctx);

    const call = async (action: string): Promise<Outcome<Json>> =>
      invoke.invoke({ action, input: {}, authority: { of: "human", basis: "opened Books" }, reason: "Read the books" });

    const Books = () => {
      const [tab, setTab] = useState<Tab>("spend");
      const [open, setOpen] = useState("");
      const [data, setData] = useState<Loaded | undefined>(undefined);
      const [tick, setTick] = useState(0);

      useEffect(() => {
        let gone = false;
        const read = async () => {
          const [spend, split, timing, review, repeating, checks] = await Promise.all([
            call(ACTIONS.spend!),
            call(ACTIONS.split!),
            call(ACTIONS.timing!),
            call(ACTIONS.review!),
            call(ACTIONS.repeating!),
            call(ACTIONS.checks!),
          ]);
          if (gone) return;
          const value = (out: Outcome<Json>) => (out.ok ? (out.output as unknown) : undefined);
          const problem = (out: Outcome<Json>) => (out.ok ? undefined : out.refused.message);
          if (!spend.ok && !split.ok) {
            setData({ error: problem(spend) });
            return;
          }
          setData({
            spend: value(spend) as SpendOut | undefined,
            split: value(split) as SplitOut | undefined,
            timing: value(timing) as TimingOut | undefined,
            timingError: problem(timing),
            review: value(review) as UnreviewedOut | undefined,
            repeating: value(repeating) as Loaded["repeating"],
            checks: value(checks) as Loaded["checks"],
          });
        };
        void read();
        return () => {
          gone = true;
        };
      }, [tick]);

      const charges = data?.spend?.charges ?? 0;
      const waiting = data?.review?.count ?? 0;
      const bad = data?.checks?.checks.filter((c) => c.severity === "bad").length ?? 0;
      const toggle = (id: string) => setOpen(open === id ? "" : id);
      const convention =
        data?.spend?.convention === "expenses_positive"
          ? "Spending is stored as a positive amount."
          : data?.spend?.convention === "expenses_negative"
            ? "Spending is stored as a negative amount."
            : "The amounts do not share one sign, so totals may be off.";

      const body = () => {
        if (!data) return html`<p class="books-query-lead">Reading the charges…</p>`;
        if (data.error) return html`<p role="alert">${data.error}</p>`;
        if (!charges) return html`<p class="books-query-lead">No charges yet. They show here once statements are on the map.</p>`;
        return html`
          <p class="books-query-lead">${charges} charges. ${waiting ? html`<b>${waiting}</b> still to review.` : "Nothing is waiting for review."} ${bad ? html`<b>${bad}</b> look wrong.` : ""}</p>
          ${data.timing
            ? html`<p class="books-query-dates">Company started ${data.timing.incorporated_on ?? "unknown"}. HST registered ${data.timing.hst_registered_on ?? "unknown"}.${data.timing.year_end ? ` Year end ${data.timing.year_end}.` : ""}</p>`
            : data.timingError
              ? html`<${Notice} bad>${data.timingError}</${Notice}>`
              : null}
          <${Tabs} items=${[
            ["spend", "Spend"],
            ["paid", "Who paid"],
            ["timing", "Tax timing"],
            ["review", "To review"],
            ["repeating", "Repeating"],
            ["checks", "Checks"],
          ] as const} value=${tab} onPick=${setTab} />
          ${tab === "spend" ? spendList() : null}
          ${tab === "paid" ? paidList() : null}
          ${tab === "timing" ? timingList() : null}
          ${tab === "review" ? reviewList() : null}
          ${tab === "repeating" ? repeatList() : null}
          ${tab === "checks" ? checkList() : null}
        `;
      };

      const spendList = () => {
        const rows = data?.spend?.rows ?? [];
        return html`<div>
          <p class="books-query-lead">${convention} Total ${formatMoney(data?.spend?.total ?? 0)}.</p>
          ${data?.spend?.problem ? html`<${Notice} bad>${data.spend.problem}</${Notice}>` : null}
          ${rows.length
            ? html`<div class="ui-list">${rows.map(
                (r) => html`<${Row} key=${r.key} wide
                  status=${html`<${Status} tone="off">Spend</${Status}>`}
                  title=${r.key}
                  detail=${`${r.count} ${r.count === 1 ? "charge" : "charges"}`}
                  aside=${html`<b>${formatMoney(r.spent)}</b>`}
                  open=${open === r.key}
                  onToggle=${() => toggle(r.key)} />`,
              )}</div>`
            : html`<p class="books-query-lead">Nothing to add up in this range.</p>`}
        </div>`;
      };

      const paidList = () => {
        const s = data?.split;
        if (!s) return html`<p class="books-query-lead">Who paid could not be read.</p>`;
        const rows: [string, Tone, string, Side | undefined, Ambiguous[]?][] = [
          ["company", "done", "Company", s.company],
          ["owner", "done", "Personal", s.owner],
          ["unclear", "todo", "Unclear", { count: s.ambiguous.count, spent: s.ambiguous.spent }, s.ambiguous.items],
        ];
        return html`<div class="ui-list">${rows.map(
          ([id, tone, label, side, items]) => html`<${Row} key=${id}
            status=${html`<${Status} tone=${tone}>${label}</${Status}>`}
            title=${label === "Unclear" ? "Needs a person" : label}
            detail=${`${side?.count ?? 0} ${(side?.count ?? 0) === 1 ? "charge" : "charges"}`}
            aside=${html`<b>${formatMoney(side?.spent ?? 0)}</b>`}
            open=${open === id}
            onToggle=${() => toggle(id)}>
            ${items?.length
              ? html`<ul>${items.map((item) => html`<li key=${item.id}>${item.date ?? "No date"} · ${item.merchant}${item.amount !== undefined ? ` · ${formatMoney(item.amount)}` : ""} · ${reason(item.reason)}</li>`)}</ul>`
              : html`<p>Each of these is on a statement that says so.</p>`}
          </${Row}>`,
        )}</div>`;
      };

      const timingList = () => {
        if (data?.timingError) return html`<p role="alert">${data.timingError}</p>`;
        const t = data?.timing;
        if (!t) return html`<p class="books-query-lead">Tax timing could not be read.</p>`;
        const groups: [string, Tone, string, TimingRow[]][] = [
          ["pre", "bad", "Before", t.pre_incorporation],
          ["hst", "check", "Early", t.before_hst],
          ["ok", "done", "After", t.eligible],
        ];
        return html`<div>
          <p class="books-query-lead">Before the company started, before HST registration, and after it. A charge can be in the first two. After registration it may count toward HST. The tax is not worked out here.</p>
          <div class="ui-list">${groups.map(
            ([id, tone, label, rows]) => html`<${Row} key=${id} wide
              status=${html`<${Status} tone=${tone}>${label}</${Status}>`}
              title=${label === "Before" ? "Before the company" : label === "Early" ? "Before HST registration" : "After HST registration"}
              detail=${`${rows.length} ${rows.length === 1 ? "charge" : "charges"}`}
              open=${open === id}
              onToggle=${() => toggle(id)}>
              ${rows.length
                ? html`<ul>${rows.slice(0, 30).map((r) => html`<li key=${r.id}>${r.date} · ${r.merchant}${r.amount !== undefined ? ` · ${formatMoney(r.amount)}` : ""}</li>`)}</ul>`
                : html`<p>None in this group.</p>`}
            </${Row}>`,
          )}</div>
        </div>`;
      };

      const reviewList = () => {
        const rows = data?.review?.charges ?? [];
        if (!rows.length) return html`<p class="books-query-lead">Nothing is waiting for review.</p>`;
        return html`<div class="ui-list">${rows.map(
          (r) => html`<${Row} key=${r.id} wide
            status=${html`<${Status} tone="todo">Review</${Status}>`}
            title=${r.merchant}
            detail=${r.date ?? "No date"}
            aside=${r.amount !== undefined ? html`<b>${formatMoney(r.amount)}</b>` : ""}
            open=${open === r.id}
            onToggle=${() => toggle(r.id)} />`,
        )}</div>`;
      };

      const repeatList = () => {
        const rows = data?.repeating?.subscriptions ?? [];
        if (!rows.length) return html`<p class="books-query-lead">No charge repeats across three months.</p>`;
        return html`<div class="ui-list">${rows.map(
          (r) => html`<${Row} key=${r.merchant}
            status=${html`<${Status} tone=${r.jumps.length ? "check" : "done"}>${r.jumps.length ? "Jump" : "Steady"}</${Status}>`}
            title=${r.merchant}
            detail=${r.months.join(", ")}
            answer=${r.jumps.length ? `Was ${formatMoney(r.jumps[0]!.before)}, then ${formatMoney(r.jumps[0]!.after)}` : "Same each month"}
            aside=${html`<b>${formatMoney(r.typical)}</b>`}
            open=${open === r.merchant}
            onToggle=${() => toggle(r.merchant)}>
            ${r.jumps.length
              ? html`<ul>${r.jumps.map((j) => html`<li key=${j.from}>${j.from} to ${j.to}: ${formatMoney(j.before)} then ${formatMoney(j.after)}</li>`)}</ul>`
              : html`<p>No month jumped by more than a tenth.</p>`}
          </${Row}>`,
        )}</div>`;
      };

      const checkList = () => {
        const rows = data?.checks?.checks ?? [];
        if (!rows.length) return html`<p class="books-query-lead">Nothing looks wrong.</p>`;
        return html`<div class="ui-list">${rows.map(
          (r, i) => html`<${Row} key=${`${r.code}-${i}`} wide
            status=${html`<${Status} tone=${r.severity === "bad" ? "bad" : "check"}>${r.severity === "bad" ? "Wrong" : "Check"}</${Status}>`}
            title=${r.message}
            detail=${`${r.ids.length} ${r.ids.length === 1 ? "row" : "rows"}`}
            open=${open === `${r.code}-${i}`}
            onToggle=${() => toggle(`${r.code}-${i}`)} />`,
        )}</div>`;
      };

      return html`<${Page}><div class="books-query">
        <h2>Books</h2>
        ${body()}
        <${Foot}><span>${waiting ? `${waiting} still to review. Mark them where the charges are kept.` : "Nothing here is saved."}</span><${Button} primary onClick=${() => setTick(tick + 1)}>Refresh</${Button}></${Foot}>
      </div></${Page}>`;
    };

    ctx.get<SlotFill>("slot.fill").fill({ slot: "center", name: "books", title: "Books", view: Books });
  },
};

function reason(code: string): string {
  if (code === "no_statement") return "No statement";
  if (code === "statement_missing") return "Statement not on the map";
  return "Paid by is neither personal nor company";
}

export default plugin;

# books-query

Read-only questions over a company's bookkeeping on a map: statements and
charges. It does not define those types and it never writes. People open
**Books**. Agents call the same actions through `act`.

The books plugin is not in this repository. Field names below are the ones
seen on a hosted map, plus aliases this plugin also accepts. A name it
cannot find is reported by `books-query.seen` and, where the question
cannot be answered, refused in words that say what was looked for.

## What it answers

| Action | Question |
|---|---|
| `books-query.spend` | Money going out between two days, by merchant or by category |
| `books-query.split` | Company, personal, and charges that are neither |
| `books-query.timing` | Before `incorporated_on`, and before or after `hst_registered_on` |
| `books-query.unreviewed` | Charges whose `review` is `new` |
| `books-query.recurring` | Merchants that repeat monthly, and a month that jumped in price |
| `books-query.quality` | Signs, heading lines, coverage gaps, duplicates, filename months |
| `books-query.seen` | Which field names were actually present |
| `books-query.page` | One page of raw rows, at most 200, with a cursor |
| `books-query.all` | All of the questions in one answer |

Spending is money going out. Bank files do not agree on sign: a deposit
can be stored negative while purchases are positive. The majority of
purchase-like lines decides. A line that breaks that, and a line that
looks like an interest rate or a column heading, is left out of the total
and listed by `books-query.quality`.

Merchant names are cleaned (processor prefixes, a trailing city and
province, store numbers). `aliases` maps a raw or cleaned name to the
words to show. `strip` is a list of regular expression sources removed
before that cleaning.

A charge is company or personal from its statement's `paid_by` (`company`
or `owner` / personal). No statement, a statement that is not on the map,
or any other `paid_by` is ambiguous.

`books-query.timing` is refused when there is no `books.settings` item, or
the one it uses has neither date. A charge before incorporation is also
before HST registration when registration is later. On or after
`hst_registered_on` the charge may be an input tax credit. The tax is not
calculated.

`review` `new` is still to review. `review` `none` has been reviewed. A
missing review is not counted as unreviewed; `books-query.seen` shows
whether the field was there.

Repeating means the same cleaned merchant in at least three months, about
a month apart. A jump is a month whose total moved by at least 10% and
$1.00 against the month before.

Checks include: a deposit with the same sign as spending, a purchase with
the opposite sign, a rate or heading stored as a charge, a gap or overlap
in one account's statement periods, two charges with the same day, merchant
and amount, and a filename whose month is outside the statement period.

## Field names

Compared with case, underscores and hyphens ignored. The first name that
is present wins.

| Fact | Tried, in order |
|---|---|
| Settings `incorporated_on` | `incorporated_on`, `incorporated`, `incorporation_date`, `incorporated_date` |
| Settings `hst_registered_on` | `hst_registered_on`, `hst_registered`, `hst_registration_date`, `hst_registration` |
| Settings `year_end` | `year_end`, `fiscal_year_end`, `year_end_mmdd` (`MM-DD`) |
| Statement account | `account`, `account_name`, `account_number`, else the title |
| Statement issuer | `issuer`, `bank`, `institution`, `card` |
| Statement period | `period` (`YYYY-MM-DD/YYYY-MM-DD` or `YYYY-MM`), else `period_start` and `period_end` |
| Statement filename | `filename`, `file_name`, `source_file`, `file` |
| Statement `paid_by` | `paid_by`, `payer`, `whose` |
| Charge date | `date`, `posted_on`, `posted`, `transaction_date`, `trans_date`, `txn_date` |
| Charge merchant | `merchant`, `description`, `desc`, `payee`, `memo`, `details`, `narrative`, `name`, then `title` |
| Charge amount | `amount`, `total`, `amt`, `value`, else `debit` minus `credit` |
| Charge statement | `statement`, `statement_id`, `on_statement`, else any link whose other end is a `books.statement` |
| Charge `review` | `review`, `reviewed` |
| Charge category | `category`, `gl`, `account_category`, `class`, `bucket` |

`books-query.page` returns items as stored, with links on a charge whose
statement field did not match a statement. The command below reads those
pages and runs the same questions locally.

Dates are read as `YYYY-MM-DD`, `1 Jan 2024` or `Jan 1, 2024`. A numeric
`MM/DD/YYYY` is not guessed. Amounts may be numbers or text (`$1,234.56`,
`($12.50)`).

## On a local map

This fork loads the plugin from [app/tree.ts](../../app/tree.ts) (server)
and [app/page-tree.ts](../../app/page-tree.ts) (the Books view). After
`npm install` in this checkout:

```
npm run dev
```

or `npm run map -- serve`. Open the page and choose Books. The Plugins
switch turns the server and the page entries off and on together. Off,
the actions are not declared and the view is not listed. Items already
on the map stay.

`npm test` runs [test/books-query.test.ts](../../test/books-query.test.ts)
with made-up merchants. The test stand-in [stub.ts](stub.ts) defines the
books types only there. Do not load it beside the real books plugin.

## On a hosted map

This repository cannot upload a plugin to a running hosted map, and it
cannot deploy to app.archipelago.tools by itself. That app is not this
checkout.

What the code does support:

- A hosted map is a server started with extra origins or hosts
  (`hosted` in [app/tree.ts](../../app/tree.ts)). Its plugins are the
  entries in `serverTree` and `pageTree`, plus plugin folders on that
  machine ([runtime/folders.ts](../../runtime/folders.ts)).
- Folders are named with `--plugins`, `ARCHIPELAGO_PLUGINS`, or
  `npm run map -- plugins add`. They are read when the process starts.
  Adding one, or changing what a folder lists, needs a restart
  ([runtime/README.md](../../runtime/README.md)).
- The Plugins switch turns an entry that is already in the tree on or
  off. It cannot add an entry. A host may set `pageOnly` on the switch
  ([plugins/switch/README.md](../../plugins/switch/README.md)): server
  entries then show as kept by the host, and `switch.set` refuses them.
- The install proposal in [guide/plugin-install.md](../../guide/plugin-install.md)
  is not built, and that note says a hosted map would not load it.

So an admin deploys this plugin by running a server built from a tree
that contains the `books-query` entries (this fork's `serverTree` and
`pageTree`) and restarting that process. Merging this branch does not
put the plugin on a host that starts from a different tree. There is no
action, token or admin screen in this repo that copies the plugin onto
app.archipelago.tools.

The plugin is safe to leave on for a hosted map: it only reads. It is
not swapped out the way the code tool is.

Until that process is restarted with this code, `books-query.page` is
not declared and the command below stops with that refusal.

## The command

`ARCHIPELAGO_TOKEN` is the bearer token. `ARCHIPELAGO_URL` defaults to
`https://app.archipelago.tools/mcp`. The token is not printed and not
sent on if the address redirects.

```
ARCHIPELAGO_TOKEN=… node plugins/books-query/cli.ts spend --from 2024-01-01 --to 2024-03-31
ARCHIPELAGO_TOKEN=… node plugins/books-query/cli.ts all
```

Questions: `spend`, `split`, `timing`, `unreviewed`, `recurring`,
`quality`, `seen`, `all`. `--by merchant` or `--by category`. `--limit`
is the page size, at most 200.

The command calls `books-query.page` over JSON-RPC (`initialize`, then
`tools/call` of `act`), follows `next` until it stops, and answers with
the same code as the actions. The map's own `query` tool returns at most
`QUERY_MAX` rows and a count of how many more, with no cursor
([plugins/mcp/index.ts](../../plugins/mcp/index.ts)), so this command
does not page that tool. `get` is capped at 50 and is not used either.

## Assumptions

- Types are `books.settings`, `books.statement` and `books.charge`. A
  statement link is any link whose other end is a statement. The test
  stand-in uses `books.on_statement`; a live map may use only a field.
- `paid_by` `owner` and `company` are the split. Other words stay ambiguous.
- `review` `new` and `none` are the review states that were observed.
  `reviewed`, `done` and `booked` are treated as reviewed.
- HST eligibility is the date compared with `hst_registered_on`, not a
  tax figure, and not a guess at whether the charge was taxable.
- Category exists only when a charge has a category field. Otherwise
  spend by category is Uncategorised.
- One settings item is used: the one with the most of the three dates.
  Further ones are a check, not a merge.

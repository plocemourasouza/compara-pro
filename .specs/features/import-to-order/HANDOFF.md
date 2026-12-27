# Handoff — buyer import → comparison → order → delivery forecast

Written 2026-12-14 at the end of a long session (context > 150k). Reader has ZERO context.
Repo: /Users/paulosouza/Development/price-comparison-poc · dev server: `bun run dev` (port 3150) ·
DB: Docker container `price-comparison-db` (OrbStack, `docker compose up -d`, host port 5435).

## Done in the previous session (verified, pushed to main + dev, Vercel deployed)
- 28b05c4 — buyer import (CLIENT_REQUIREMENTS) accepts Portuguese headers (`readClientRow` in src/lib/file-mapping.ts).
- eb03e74 — buyer sheet: `Preço`/`Valor` used as target price when there is no `Preço Alvo`.
- 88dca44 — Next.js 16.4.3 → 16.5.1 (security).
- User confirmed IN PRODUCTION: supplier import of docs/lista-precos-representante.xlsx OK; buyer import of
  docs/lista-precos-comprador.xlsx OK (both sheets untracked in docs/, 500 rows each).

## The new request (user's words, translated)
1. After the import finishes, the buyer must land on (or get access to) a screen showing their list with the
   prices from the suppliers' CURRENT price lists. **Problem reported: that screen did not load after import.**
2. Buyer can show/hide individual suppliers (columns).
3. Buyer can tick which products they want to order.
4. On confirming the selection, the system creates an order (Pedido) for the representative and tells the
   buyer the order is "em análise".
5. When the representative confirms the order in their area, they must provide a delivery forecast date.

## What already exists (from a quick `find` — NOT yet read, verify before relying on it)
- Buyer: src/app/client/compare/page.tsx, client/history/[id], client/pre-orders(+[id]), client/upload/upload-client.tsx
  (success card shows counts only — no link/redirect to the comparison; likely gap for item 1).
- APIs: api/compare, api/comparison/{create,[id],[id]/parecer,history}, api/pre-order/{create,create-batch,[id],bulk-action,list,stats}.
- Representative area routes live under src/app/supplier/** (pre-orders, clients/[id]/indicacoes/[uploadId]).
- FileProcessor already precomputes the comparison after a buyer import (OptimizedProductMatcher.createComparison).
- Prisma: `enum PreOrderStatus { ACTIVE, FINALIZED, REJECTED }` — NO delivery-forecast field found on PreOrder
  (item 5 needs a migration). Rule: PreOrder has exactly 1 representative + 1 client (representativeId from carteira).

## Rules to honour (AGENTS.md / RULES.md / DESIGN.md)
- On screen the object is "Pedido"; never "pré-pedido". Code/routes stay pre-order/PreOrder.
- Comparison standard = landing desk: suppliers in columns, lowest price green, "Melhor oferta" column; buyer may pick a higher price.
- shadcn shadows only; no orange. Commit + push to main AND dev after finishing.
- TDD; full Vitest + Playwright (`BASE_URL=http://localhost:3150 --workers=1`).

## Decisions from the user (grilling)
- Q1 (2026-12-14): items from several suppliers → **one Pedido per representative**.

- Q2 (2026-12-14): on confirmation the Pedido goes "Em análise" → "Confirmado"; buyer gets an in-app notification
  with the forecast date, also shown on the order detail; optional representative note. **One forecast date per Pedido.**
- Q3 (2026-12-14): representative may **reject** the Pedido — **reason is mandatory**.
- Q4 (2026-12-14): representative may **accept partially**, choosing which items will be delivered
  (forecast date still per Pedido).
- Q5 (2026-12-14): non-accepted items stay in the same Pedido marked **"Não atendido"** (optional reason),
  visible to the buyer on the order detail; buyer may re-order them from the comparison screen (new Pedido).
  No automatic re-routing.
- Q6 (2026-12-14): when the buyer import completes, **redirect straight to the comparison screen** (no
  intermediate result card). Import row errors, if any, must still be surfaced there (e.g. a banner).
- Q7 (2026-12-14): hiding a supplier also **removes it from the "Melhor oferta" calculation** (recomputed over
  visible suppliers only). Visibility is per comparison, not a saved global preference.
- Q8 (2026-12-14): ticking a product preselects the "Melhor oferta" supplier (green); buyer switches by clicking
  another supplier's price in the same row. Quantity comes from the sheet and is editable before confirming.
  "Marcar todos" ticks all visible products, each at its best offer.

## Still open (ask in the new session, one at a time)
- ~~Representative notified of new Pedido?~~ RESOLVED: already exists (pre-order-service.ts:142 on create;
  :320 notifies the client on status change) — reuse.
- ~~Buyer cancel?~~ RESOLVED Q9 (2026-12-14): buyer may cancel while "Em análise" (representative has not
  answered yet); not after confirmed/rejected/partial. Cancelling notifies the representative; reason optional.
- ~~No-offer products?~~ RESOLVED Q10 (2026-12-14): shown as **"Sem oferta"**, checkbox disabled, sorted last;
  header summary ("480 com oferta · 20 sem oferta") with a filter to show only them.

Grilling closed — all open questions resolved.

## REVISION after planning (2026-12-14) — supersedes Q1
- Q1' : keep **one Pedido per SUPPLIER** (current schema, PreOrder.supplierId required). The buyer submits the
  whole selection in **one action**; the system creates one Pedido per supplier, each landing in the
  representative's area. No change to the PreOrder↔supplier relation. Planner's D-1 (supplierId optional +
  per-item supplier) is DROPPED; plan.md must be revised accordingly (T-11/T-12 dashboard rework likely gone).
- D-2 (2026-12-14, user approved): ADDITIVE schema changes allowed — PreOrder delivery forecast date,
  rejection reason; PreOrderItem status ("Não atendido") + optional reason; PreOrderStatus gains Cancelado and
  Parcial (or equivalent). Nothing removed or retyped; existing rows stay valid. Versioned migration (runs on
  prod via Vercel build on push — ask before pushing). Do NOT store these in `notes`.
- D-3 (2026-12-14, SUPERSEDED 2026-12-21): ~~representative sees Pedidos of any supplier they represent~~.
  Now: **a Pedido is scoped to its single representative agency (`PreOrder.representativeId`) for respond, read
  and list.** The agency must also still represent the supplier (`representativeOwnsPreOrder` in
  /Users/paulosouza/Development/price-comparison-poc/src/lib/services/pre-order-scope.ts). Another agency that
  represents the same supplier gets 403 and sees nothing. ADMIN and CLIENT rules unchanged.
- D-4 (2026-12-14): comparison opens with **nothing ticked** (changes compare-client.tsx:178-182); "Marcar todos" +
  row ticks; "Solicitar pedido" button shows the selected-item count.
- E2E specs asserting old labels / approve-without-date are updated as a requirement change (allowed).

## Status at HEAD (supersedes the old "Suggested next steps": discovery, grilling and planning are DONE)
The plan was implemented in bb2fb79, dcef0cd and 9cc4f1d (+ 8ec6d2a E2E updates). Do not re-run discovery.
Superseded in plan.md: T-13 `supplier-visibility-menu.tsx` and US-02 AC1 ("at least one supplier visible") were
replaced by the F-3 chips, which include "Nenhum". Parcial Pedidos count their accepted items as confirmed value in
dashboards/stats (owner choice recorded at plan approval); plan.md "Risks"/"Out of scope" text saying otherwise is stale.
The plan's Definition of Done boxes were never ticked; E2E/build/verify-cycle were not run in the 2026-12-21 pass.

## Follow-up after production test (2026-12-14)
- F-1: "Parecer da operação" shows only when economiaEstimada > 0 (done, committed in dcef0cd).
- F-2: product list shows the **top-3 offers per product** in fixed columns "1º / 2º / 3º" (supplier name + price;
  1º green; click any to select) instead of one column per supplier.
- F-3: supplier filter = always-visible strip of toggle chips (one per supplier) + "Todos"/"Nenhum", replacing the
  dropdown menu. A hidden supplier leaves the per-row ranking (1º/2º/3º computed over visible suppliers only);
  Melhor oferta and current ticks follow. Per comparison, not persisted.
- F-4 (2026-12-14, supersedes F-2 — user: "não ficou bom"): back to **one column per supplier, supplier name in the
  header**. Columns = visible suppliers (chips from F-3); if more than 3 are visible, show the **3 that win the most
  rows** (among visible), others swap in via the chips. Per row, the lowest price is the winner: **bold, green text,
  light-green background, "Melhor" badge**; other prices neutral. Clicking any price selects that supplier. Drop the
  1º/2º/3º columns. Fake supplier sheets for testing: docs/lista-precos-distribuidora-horizonte.xlsx,
  docs/lista-precos-atacado-vale-verde.xlsx.

## 2026-12-21 review fixes (uncommitted on top of 8ec6d2a)
Database/env setup (local and remote) is intentionally unchanged by owner decision.
Changed:
- Import: pt-BR number parsing (`parseCellNumber` in src/lib/services/parsing-utils.ts; "12,50" is 12.5, "1.234,56"
  is 1234.56, "sob consulta" is empty, "1,234.56" rejects the row); raw CSV reading, separator detection, UTF-8/Windows-1252
  decoding, shared reader src/lib/spreadsheet-reader.ts; numeric SKU/code kept as text; real spreadsheet row numbers in
  errors; 0 imported rows is a failure on the upload screen; pt-BR CSV template (src/app/client/upload/template-csv.ts).
- Compare: the 3-column cap only decides which cells are drawn; winner/"Melhor oferta"/filters use all enabled
  suppliers. The "Melhor oferta" column is back (DESIGN.md palette/line 39 updated). Tie goes to a drawn column.
  Banner reads `body.upload.errors`; manual match merges the selection; integer quantities; "Valor Total" is price x quantity.
- Pedido backend: agency scoping (D-3 above) incl. supplier dashboard/insights and company counts; PARTIAL answer uses a
  fixed number of statements; create-batch/comparison-create no longer leak error.message (PreOrderCreateError);
  legacy POST /api/pre-order/create answers 410; input bounds (MAX_ITEMS 5000, bulk 100, quantity INT4, notes 2000);
  unlinking a supplier is blocked with 409 while ACTIVE Pedidos exist.
- Pedido UI: admin read-only detail, notifications revert on failure, panels refetch on 409, admin /admin/notifications page.
- Insights: comparison freshness also tracks product edits and carteira changes; rep ranking by PreOrder.representativeId;
  savings from items (target - best) x quantity; vocabulary Em análise / confirmados / recusados; new token
  `--success-strong` for price contrast.
- Deps: next pinned 16.5.3, prisma 7.10.1, zod 4.6.7, vitest 4.1.12; multer removed; vitest.config.ts renamed .mts.
Still open:
- `Comparison.bestPriceTotal` still sums unit prices without quantity (needs backfill to change meaning).
- Dead files to delete (owner): src/components/shared/create-pre-order-dialog.tsx, the two `route.ts.bak` under
  src/app/api/pre-order/[id]/, PreOrderModal.tsx; PreOrderService.createPreOrder has no caller.
- What happens to carteira rows and existing Pedidos when an agency stops representing a supplier (only the 409 guard exists).
- bulk-action is not atomic across Pedidos (each Pedido is).
- Not run: Playwright, verify-cycle, build.

## 2026-12-26 — pending-items pass (committed locally on main, NOT pushed)

Reader has zero context. Working tree on `main` holds uncommitted work from parallel agents.
Everything below marked "agent-reported" was NOT re-verified by the orchestrator: check the diff and re-run before trusting.

### Done in the working tree
- T1 dead code (agent-reported: tsc clean, 63/63 neighbouring tests): `git rm` of create-pre-order-dialog.tsx, PreOrderModal.tsx,
  two `route.ts.bak`, `pre-orders-client.tsx.backup`; `PreOrderService.createPreOrder` removed.
  Legacy `POST /api/pre-order/create` stays and answers 410.
- T1 leftovers (2026-12-26): `createPreOrderSchema`/`CreatePreOrderData` and their tests removed from src/lib/validations/pre-order.ts
  (no prod caller); stale `createPreOrder` mock in src/app/api/pre-order/create/route.test.ts and stale comments in create/route.ts
  and e2e/pre-orders-standard.spec.ts removed.
- T2 `bestPriceTotal` = Σ(bestPrice × quantity; quantity missing/≤0 counts as 1) (agent-reported: 262/262, tsc clean):
  optimized-product-matcher.ts (+ optimized-product-matcher.totals.test.ts), parecer-facts.ts (economiaEstimada quantity-weighted),
  parecer-service.ts (+2 tests). No existing expectation changed.
  Migration `prisma/migrations/20261226120000_backfill_comparison_best_price_total/` CREATED, NEVER APPLIED. Local dry-run in a
  rolled-back transaction: 47 of 56 comparisons change; second run changes 0.
  **Pushing `main` applies it to remote Supabase (Vercel build runs `prisma migrate deploy`) — needs the owner's explicit OK.**
  Found, not fixed: src/lib/actions/matching.ts (manual match) never recalculates `bestPriceTotal`/matched counts and does not
  update `bestPrice` when a match already exists → stored total goes stale, parecer percentage can drift.
- T3 bulk-action all-or-nothing (agent-reported: 129/129 pre-order tests): route.ts now calls `respondMany` in
  src/lib/services/pre-order-lifecycle.ts — ONE interactive transaction for the batch, ids processed in sorted order, buyers
  notified only after commit; errors carry `failedPreOrderId` (403 other agency/unknown id, 409 no longer under review, 500).
  `respond` was split into read+validate / write / notify (behaviour meant to be unchanged — REVIEW this refactor, it is wider
  than the one function asked for). route.test.ts rewritten against an in-memory fake that restores state on throw.
  No caller of bulk-action exists in src or e2e.
  Open (see the bulk-action bullets below): no rollback or concurrency test against real Postgres; batch timing not measured
  on the Supabase pooler or against the Vercel function limit.
- Integration check by the orchestrator, all three diffs together (2026-12-26): `bun run typecheck` exit 0;
  `./node_modules/.bin/vitest run` 86 files / 821 tests passed; `bun run lint` 0 errors, 1 warning.
- Bulk-action rewritten set-based (`respondMany`, `POST /api/pre-order/bulk-action`), replacing the per-Pedido loop. All-or-nothing in
  one interactive transaction: one read, one conditional status update (only Pedidos still "em análise"; fewer rows than expected → 409),
  one item update on confirm. Round trips no longer grow with batch size (before: ~6-7 statements per Pedido). Accepts only confirm or
  reject; partial answers stay per-Pedido.
- Bulk-action response contract: 200 `{ message, updatedCount }`; 403 `{ error, failedPreOrderId }` for another agency's or unknown Pedido;
  409 `{ error, failedPreOrderId }` when a Pedido is no longer under review; 500 `{ error }` with no id for infrastructure errors.
  403 wins over 409. Buyers are notified only after commit. No UI or E2E caller exists.
- Bulk-action open: no real-database rollback or concurrency test. A single set-based UPDATE does not guarantee row-lock order, so two
  overlapping batches could deadlock (Postgres aborts one → full rollback, generic 500, retry works). Notifications after commit are
  still one per Pedido, so a very large batch could commit and still hit a serverless time limit before responding.
- Parecer ranking: the top-5 opportunities are ranked by quantity-weighted saving, the same rule as `economiaEstimada`.
- Dependencies: react/react-dom 19.2.7 → 19.3.1; @types/react 19.3.4; @types/react-dom 19.3.0; 26 `@radix-ui/*` packages to their latest
  minors (published 2026-12-25, under a day before the upgrade). No source change needed.
- Unit suite after all changes above (last agent run): 86 files / 824 tests passing; typecheck clean. Supersedes the 821 figure above.

### Agency stops representing a supplier — findings (read-only map, agent-reported, file:line in code)
Today the unlink hard-deletes the `RepresentativeSupplier` row and nothing else. Guard: only `status: "ACTIVE"` Pedidos block (409).
- Carteira (`SupplierClient`) rows survive, still naming the old agency (`representativeCompanyId`).
- Buyer matching still offers that supplier's products (matching looks only at the carteira): optimized-product-matcher.ts:389-401.
- Submitting an order then throws "Fornecedor sem representante ativo" INSIDE the transaction → the WHOLE batch is lost,
  including other suppliers' orders: pre-order-service.ts:109-125.
- The agency loses its own history: past Pedidos of that supplier vanish from list/stats and open as 403
  (scope uses current links): pre-order-scope.ts:18-43. Buyer and admin still see them. Admin ranking (by representativeId)
  and admin companies screen then disagree.
- Agency cannot undo: re-adding returns 409 "Fornecedor já cadastrado" (representative/suppliers/route.ts:164-181); only admin relinks.
- A second agency is blocked by the stale carteira rows (supplier/clients/route.ts:223-236); it can delete them as a workaround.
- Suspected race: guard count and delete are not in one transaction.
- Confirm dialog only says products are kept (fornecedor-detail-client.tsx:87-91).
Policy options for the owner (not decided):
- A. Keep history, stop new business — old agency still reads its past Pedidos; its buyers stop getting that supplier's offers.
  Size M, no schema change. Closest to current code. Risk: loosened reads must not loosen respond rights or leak across agencies.
- B. Also remove carteira rows on unlink — size S (M with history reads). Irreversible; relinking does not restore clients.
- C. End-date the link (`endedAt`) — size L, schema change + migration; clean reactivation.

### Not started
- Full gate: `bun run typecheck`, `bun run lint`, `bun run test`, Playwright (`BASE_URL=http://localhost:3150 --workers=1`,
  `DATABASE_URL` from `.env.local`, dev server on 3150 was DOWN), `bun run verify:cycle`,
  `./node_modules/.bin/next build` (NOT `bun run build`: it runs `prisma migrate deploy` and `DIRECT_URL` in `.env` is remote).
- push (main + dev).
- Owner decisions: push (= prod deploy + backfill; after cutover rerun the backfill SQL once, because the migration runs before the new
  code serves and a comparison created by old code in that window keeps the old value); unlink policy A/B/C; fix manual-match staleness now or later;
  commit or gitignore docs/lista-precos-{comprador,representante}.xlsx.

### Outside this repo
route-guard hook fix sits UNCOMMITTED in /Users/paulosouza/Development/osforge (branch intake/pacote-02): hooks/route-guard.py,
tests/hooks/cases.tsv (CC-99..CC-105), 14 fixture files. Contracts 73/73, race test 5/5. Not deployed.

### Gate on the final tree (2026-12-26, run by a QA agent against the LOCAL database, localhost:5435)
- `bun run typecheck` exit 0 · `bun run lint` 0 errors, 1 warning (`<img>` in the brand lockup) · `vitest run` 86 files / 824 tests ·
  `./node_modules/.bin/next build` exit 0, 45/45 pages · Playwright `--workers=1` 60/60.
- Authenticated manual checks: new comparison over a 500-item list → API, DB and history agree on `bestPriceTotal` 295087.77
  (unit-price sum would be 13169.06). bulk-action: valid id + bogus id → 403 naming the bogus id, valid Pedido unchanged;
  buyer/admin 403; anonymous 401; two valid → 200 both FINALIZED; one ACTIVE + one finalized → 409, ACTIVE one unchanged.
- Radix/cmdk in Chromium, no console errors: radio group arrows in the response panel, tabs, unit combobox, cmdk inside a dialog.
- `bun run verify:cycle` FAILED twice while printing exit 0: the script relied on an old 4-item seed list whose product codes no
  longer exist in the local suppliers' active catalogs, picked "first upload" with no filter, and never stopped on a failed step.
  FIXED the same day: scripts/verify-cycle.cjs is now self-contained (creates two suppliers in the demo buyer's carteira, imports
  price lists and a buyer list through /api/upload, compares, asserts bestPriceTotal = Σ(price × quantity), creates two Pedidos via
  create-batch, asserts another agency gets 403, confirms with a delivery forecast, asserts FINALIZED, cleans up via the E2E
  fixture's teardown). Refuses non-local DATABASE_URL/BASE_URL; exits 1 naming the failed step. Agent-reported: two consecutive
  runs `CICLO OK — Pedido FINALIZED` exit 0, forced failure exit 1, DB row counts identical before/after.
  It shares the E2E fixture's markers (supplier prefix, file name `compra-pedido.csv`): do not run it while Playwright is running.
- Build logs `Get current user error: Dynamic server usage: Route /perfil ... used cookies` (src/lib/auth-server.ts:8); not a
  build failure; not checked whether it predates this pass.
- Not verified: the backfill migration against any real data beyond the rolled-back local dry-run; Firefox/Safari/mobile.
- Local comparisons created before this pass still hold unit-price totals because the backfill is unapplied.

## 2026-12-27 — risk-mitigation pass (committed locally on main, NOT pushed)

Reader has zero context. `main` is 10 commits ahead of `origin/main`; `dev` not updated. Nothing pushed: pushing `main` deploys on
Vercel and the build applies migration `20261226120000_backfill_comparison_best_price_total` to remote Supabase. Owner's OK pending.

Commits of this pass: `70b5b0a` (test infra), `0c62ae3` (auth-server), `b9328bb` (unlink policy, bulk-action, manual match),
`202a250` and `5f28c1e` (account-takeover fixes in carteira routes), plus the docs commit that carries this section.

### Decided and implemented
- **Agency unlink = keep history, stop new business** (option A). Reads of Pedidos by `representativeId` only
  (`preOrderReadScopeWhere`, `representativeReadsPreOrder` in src/lib/services/pre-order-scope.ts); answering still needs own
  agency AND current link. A carteira row counts for new business only while the agency it names still represents the supplier
  (src/lib/auth-scope.ts, matcher, manual match, order creation → 400 naming the supplier before the transaction). Unlink (agency
  and admin routes) locks, counts ACTIVE Pedidos, deletes in one transaction; order creation reads links `FOR SHARE` in sorted order.
- **Relink of an existing supplier stays admin-only.** Self-relink was built and reverted: without a stored marker "I left" and
  "an admin removed me" are indistinguishable. Self-service needs a schema change (owner decision).
- **Carteira is isolated per agency.** `carteiraScopeWhere` (src/app/api/supplier/clients/carteira-row.ts) = rows the caller owns
  for suppliers it currently represents. Used by every agency-reachable carteira read/write, the edit page, CNPJ reveal, counts and
  dashboard figures. Another agency of the same supplier gets 404. Before this pass these were scoped by supplier only.
- **Agencies no longer touch buyer identity or logins** (pre-existing holes, reproduced by review against the real handlers):
  add-client creates a user + activation code only for a company created by that same request (or admin); for an existing client
  the agency gets the link only, and needs a current row of its own (otherwise neutral 403). In the client PUT a non-admin cannot
  change the login e-mail, a CNPJ already stored, or the buyer's user row (name/phone/e-mail). The edit form shows those read-only.
- **Stale carteira row is reassigned only on link-request approval** (buyer-initiated), condition inside the UPDATE; answer is
  conditional on PENDING (409 otherwise).
- **bulk-action:** rows locked `ORDER BY id FOR UPDATE` before the read; one retry on deadlock/serialization (P2034, or P2010 with
  SQLSTATE 40P01/40001 from the driver adapter); notifications in one `createMany` after commit; e-mails after the response via
  `after()`, 5 s timeout each, stop after 3 consecutive failures. Integration test against local Postgres: `bun run test:db`
  (skipped unless `RUN_DB_INTEGRATION=1` and `DATABASE_URL` is `localhost:5435`).
- **Manual match** recalculates `bestPrice`, `bestPriceTotal` and counters in one transaction (shared rule in
  src/lib/services/comparison-totals.ts) and invalidates the parecer and comparison caches. `/api/compare` and `getComparison`
  cache keys now include buyer and supplier scope.
- **Test infra:** `verify:cycle` has its own markers; `user-activation.spec` removes its user; firefox + webkit projects run the
  3 `@cross-browser` tests; local-database guard by parsed URL in scripts/lib/local-db.cjs; `/perfil` build log gone
  (`unstable_rethrow` in src/lib/auth-server.ts).
- **scripts/sql/best-price-total-snapshot.sql** (manual, NEVER run): copy of current totals before the deploy, dry-run count,
  rollback. Run step 1 on remote before pushing; rerun the migration's UPDATE once after the deploy is serving.

### Verified on the final tree (2026-12-27, local database localhost:5435)
`tsc --noEmit` exit 0; `bun run lint` 0 errors, 1 warning (`<img>` in brand-mark.tsx); Vitest 978 passed, 5 skipped (the DB
suite); `bun run test:db` 5 passed, no pg deprecation warning; `./node_modules/.bin/next build` exit 0, 45/45, no warnings;
Playwright `--workers=1` 66 passed (chromium 60, firefox 3, webkit 3); `bun run verify:cycle` `CICLO OK`, exit 0.
Authenticated checks on the running app (by QA agents, last full set on the tree of `202a250`): unlink 409 with ACTIVE Pedido,
200 after; history still readable, answer refused, other agency 403; no offers/search results/orders for the unlinked supplier;
relink by the agency 409; second agency 404 on list/GET/PUT/DELETE of the first agency's client; add existing client → link only,
no code, no user; new client → code + one user; agency e-mail change 403, nothing saved; link request answered twice → 409;
manual match total equals SQL Σ(price × quantity); bulk-action 200/403/401 contract. On `5f28c1e` (by the orchestrator): agency
CNPJ change/clear → 403, company unchanged; edit page read-only fields per role.
Three adversarial review passes; the last verdict was OK TO COMMIT with notes, and its major + three minors were then fixed in
`5f28c1e` — that last commit had the full gate but NO further review pass.

### Open — owner decisions
1. Push `main` + `dev` (deploy + backfill on remote).
2. Product changes made to close account takeover — confirm or ask for another design: agencies cannot invite extra users into an
   existing client; cannot change a client's login e-mail or stored CNPJ (admin does); an agency with no row of its own for an
   existing client needs the buyer's link request (an APPROVED request no longer authorizes: the model does not record which
   agency approved — recording it needs a schema change).
3. Self-service relink for agencies (needs a stored marker → schema change).
4. Radix versions published 2026-12-25 were kept.
5. `docs/lista-precos-{comprador,representante}.xlsx` untracked: commit or ignore.

### Open — known limits, not fixed
- Agency creating a NEW client learns whether an e-mail already has an account (no code comes back); public register and
  `/api/users` reveal the same. By design the agency receives the activation code of a client it creates.
- Link requests never expire and buyers cannot cancel one or remove a link; an old PENDING request can still be approved.
- In-memory cache invalidation is per server instance; a parecer being generated during a manual match can be cached stale.
- `createComparison` caches an object shaped differently from what `getComparison` reads back, under the same key.
- Batch e-mails: timeout stops the wait, not the send; a 429 loses that e-mail. `mailer.ts` behaviour with a real provider untested.
- Neutral 403 on add-client returns earlier for "held by another agency" than for "nobody authorized" (timing).
- `src/app/api/client/dashboard/route.ts` supplier count still includes suppliers without an active agency.
- `ComparisonMatch.bestSupplierId` is not maintained by manual match (no reader found).
- No E2E test clicks a tab or opens the command palette; cross-browser coverage is 3 smoke tests.
- Not verified on real Postgres: concurrent approve/reject of a link request, unlink vs order-creation race end to end, the
  pair-based dashboard filter. Not verified at all: Safari/mobile by hand, the backfill on remote data.
- Local database leftovers from verification: 23 old `e2e-*` users, company "Fornecedor GateLink 1798401308627" with one APPROVED
  link request, three demo-buyer notifications. Harmless; not removed.
- OSForge `route-guard.py` fix (QUESTION exemption) is still uncommitted and undeployed in `/Users/paulosouza/Development/osforge`
  (branch `intake/pacote-02`); commit + deploy from the hub session.


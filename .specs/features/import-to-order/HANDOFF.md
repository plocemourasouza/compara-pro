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

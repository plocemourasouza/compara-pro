# Plan: Buyer import → comparison → Pedido → delivery forecast

Source of truth: `.specs/features/import-to-order/HANDOFF.md`, decisions Q1–Q10 and the section "REVISION after planning" (Q1', D-2, D-3, D-4). Q1' supersedes Q1.
On-screen vocabulary: **Pedido / Pedidos** (never "pré-pedido"). Code, routes and models stay `pre-order` / `PreOrder`.
Triage: **COMPLEX** (additive schema + data backfill, 2 areas, new lifecycle).

---

> **Note 2026-12-21:** this plan is implemented and has drifted (T-13 menu replaced by chips, Parcial counts in dashboards, agency-scoped Pedidos). See `/Users/paulosouza/Development/price-comparison-poc/.specs/features/import-to-order/HANDOFF.md` for deviations. DoD boxes below were not ticked.

> **APPROVED 2026-12-14 by the user** ([A]pprove), with these resolutions of the planner's open points:
> 1. Parcial Pedidos COUNT toward confirmed value in dashboards/stats — only the accepted items' total
>    (items marked "Não atendido" excluded). Adjust T-14 (stats buckets) and any dashboard query that filters
>    on FINALIZED only; add a test for it.
> 2. Extra nullable fields approved: `responseNote`, `cancelReason`, `cancelledAt` (plus forecast date + rejection reason).
> 3. New-Pedido / cancel notices go only to the agency that owns the client in the carteira.
> Execution: checkpoint after each wave; ASK before commit/push (push runs the migration on production).

## 1. Objective

When a buyer's import finishes, land them on the comparison desk built from the suppliers' current price lists. There they can hide suppliers, tick items and pick prices, and request everything in **one action**. That action creates **one Pedido per supplier**, each one "Em análise" in the representative's area. Per Pedido, the representative confirms with a delivery-forecast date, confirms partially (items marked "Não atendido"), or rejects with a mandatory reason. The buyer may cancel a Pedido while it is "Em análise".

---

## 2. Feature structure

### 2.1 Existing vs missing (verified 2026-12-14)

| Capability | State | Evidence |
|---|---|---|
| Comparison precomputed after buyer import | EXISTS (reuse) | `src/lib/services/file-processor.ts:125-137` |
| Row-level import errors stored + exposed | EXISTS (reuse) | `file-processor.ts:115-118` (`errorDetails`, max 200); `src/app/api/upload/[id]/detail/route.ts:75-80` |
| Redirect to the comparison after import | MISSING | `src/app/client/upload/upload-client.tsx:85-95` and `:149-152` only set `uploadResult` (counts card); `src/app/client/compare/page.tsx:6-18` ignores `searchParams` |
| Opening the comparison reuses the precompute | MISSING | `compare-client.tsx:188-220` → `POST /api/comparison/create` → `optimized-product-matcher.ts:159-169` always inserts a NEW comparison |
| Desk table, click-a-price to choose, editable quantity | EXISTS (reuse) | `src/components/shared/comparison-table.tsx` (`PriceOffer onSelect`, quantity `Input`); `src/components/shared/price-cell.tsx:35-75` |
| Nothing ticked at open, "Marcar todos", count on button | MISSING | `compare-client.tsx:168-186` ticks every matched row (`included: true`, lines 178-182); the button reads "Confirmar pedido" (line 736) |
| "Melhor oferta" over visible suppliers; supplier hide/show | MISSING | winner comes from the stored `match.bestPrice` (`compare-client.tsx:335`; `comparison-table.tsx` `winningSupplier`) |
| "Sem oferta" disabled / last / summary / filter | PARTIAL | checkbox disabled when unmatched (`comparison-table.tsx` `disabled={row.unmatched}`); label "Produto não encontrado nos fornecedores"; filter "Com Match/Sem Match" (`compare-client.tsx:640-642`); no sort, no summary |
| One action → one Pedido per supplier | EXISTS (reuse) | `compare-client.tsx:364-420` groups by supplier → `POST /api/pre-order/create-batch` → `pre-order-service.ts:165-283` (one transaction; empty groups silently skipped at :227) |
| Per-supplier result shown to buyer | MISSING | `create-batch/route.ts:25-29` returns only `preOrderIds` |
| Representative notified on new Pedido | **BROKEN** | `pre-order-service.ts:143-149` and `:272-280` notify `companyId = supplierId`; `createNotification` (`:459`) loads that company's users; SUPPLIER companies have no login (`prisma/schema.prisma:220`). Local DB: 0 users in SUPPLIER companies, 0 `PRE_ORDER_CREATED` notifications. |
| Buyer notified on response | EXISTS (adapt) | `src/app/api/pre-order/bulk-action/route.ts:85-132` |
| Reject requires a reason | EXISTS but lossy | `bulk-action/route.ts:63-69`; line 80 **overwrites the buyer's `notes`** with the rejection text |
| Delivery forecast, partial, per-item status, cancel | MISSING | `schema.prisma:175-217, 238-242` (enum `ACTIVE/FINALIZED/REJECTED`, no such fields) |
| Representative visibility (D-3: unchanged) | EXISTS (keep) | `pre-order-scope.ts:15`, `api/pre-order/[id]/route.ts:40-45`, `bulk-action/route.ts:44-49` (by represented supplier) |
| Status labels | old vocabulary | `src/components/shared/pre-order-table.tsx:34-45` ("Pendente/Aprovado/Rejeitado") |
| Date display off by one | latent bug | `src/lib/utils/masks.ts:194-195` `toLocaleDateString` on UTC midnight shows the previous day in BRT |
| Prisma CLI target | **PRODUCTION by default** | `prisma.config.ts:10-13` reads `DIRECT_URL‖DATABASE_URL` from `.env`; `.env:39` (Supabase) overrides `.env:21` (local). `migrate status` reported `aws-1-us-west-2.pooler.supabase.com`. |
| Dead code (leave untouched) | — | `PreOrderService.respondToPreOrder` (`:285-343`) and `getPreOrder` (`:345-396`) have no callers; `api/pre-order/[id]/*.bak` |

### 2.2 Status model (Q2, Q3, Q4, Q9 · D-2)

| On screen | `PreOrderStatus` | Change | Set by |
|---|---|---|---|
| Em análise | `ACTIVE` | label only | create |
| Confirmado | `FINALIZED` | label only | representative CONFIRM (forecast required) |
| Recusado | `REJECTED` | label only | representative REJECT (reason required) |
| Parcial | `PARTIAL` | **new value** | representative PARTIAL (forecast required, ≥1 accepted and ≥1 not) |
| Cancelado | `CANCELLED` | **new value** | buyer CANCEL, only from `ACTIVE` (reason optional) |

Per item, new `PreOrderItemStatus { PENDING, ACCEPTED, NOT_FULFILLED }` (default `PENDING`):
- CONFIRM sets every item to `ACCEPTED`.
- PARTIAL sets the chosen items to `ACCEPTED` and the rest to `NOT_FULFILLED` with an optional `notFulfilledReason`.
- REJECT and CANCEL leave items `PENDING`.

`totalAmount` keeps the ordered value. The detail API also returns `acceptedAmount`, computed over items that are not `NOT_FULFILLED`.

Every transition is allowed only from `ACTIVE`, through a conditional write `updateMany({ where: { id, status: "ACTIVE" } })` that must return `count === 1`, otherwise 409. This closes the cancel-versus-respond race. None of these values is ever written to `notes`.

### 2.3 Data model changes (one versioned, additive migration `20261214120000_pedido_lifecycle`)

- `enum PreOrderStatus`: add `PARTIAL`, `CANCELLED` (existing values kept).
- `enum PreOrderItemStatus { PENDING ACCEPTED NOT_FULFILLED }` (new).
- `enum NotificationType`: add `PRE_ORDER_PARTIAL`, `PRE_ORDER_CANCELLED`.
- `PreOrder` (all nullable):
  - `deliveryForecast DateTime? @db.Date`
  - `rejectionReason String?`
  - `responseNote String?` (the optional representative note from Q2)
  - `cancelReason String?`
  - `cancelledAt DateTime?`
- `PreOrderItem`: `status PreOrderItemStatus @default(PENDING)`, `notFulfilledReason String?`.
- Backfill: `UPDATE pre_order_items SET status='ACCEPTED'` for items of `FINALIZED` Pedidos. Nothing is removed or retyped, `PreOrder.supplierId` stays required, and seeds need no change because the new fields are nullable or defaulted.

### 2.4 Modules and seams

| Seam | File | Kind |
|---|---|---|
| Desk selection (visible best, toggle, choose, mark-all, reconcile on hide, sort, summary, selected count) | `src/lib/compare-selection.ts` (new) | pure |
| Pedido rules (transition guard, partial validation, accepted total) | `src/lib/services/pre-order-rules.ts` (new) | pure |
| Status/item labels, badge classes, `formatForecast` | `src/lib/pre-order-status.ts` (new) | pure, shared |
| Zod: respond / cancel / bulk-action | `src/lib/validations/pre-order.ts` (extend) | pure |
| Create batch (notify representative agency, per-supplier summary) | `src/lib/services/pre-order-service.ts` (edit) | I/O |
| Respond / cancel lifecycle + notifications | `src/lib/services/pre-order-lifecycle.ts` (new) | I/O |
| Comparison freshness reuse | `src/lib/services/optimized-product-matcher.ts` (add `getOrCreateCurrentComparison`) | I/O |

### 2.5 API surface

| Method + route | Change |
|---|---|
| `POST /api/comparison/create` | body `{ uploadId, reuse?: boolean }`. With `reuse`, return the latest comparison for the upload if it is newer than the newest active supplier list of the carteira and the newest carteira link; otherwise recompute. |
| `POST /api/pre-order/create-batch` | request unchanged. Response adds `preOrders: [{ id, supplierId, supplierName, itemCount, totalAmount }]`; `preOrderIds` is kept. |
| `GET /api/pre-order/[id]` | adds `deliveryForecast` (`YYYY-MM-DD`), `rejectionReason`, `responseNote`, `cancelReason`, `cancelledAt`, `representative {id,name}`, `acceptedAmount`, `clientUploadId`, `items[].{status, notFulfilledReason}`. Authorization unchanged (D-3). |
| `POST /api/pre-order/[id]/respond` (new) | REPRESENTATIVE whose represented suppliers include `preOrder.supplierId` (same rule as today). Body: `{action:"CONFIRM", deliveryForecast, note?}` · `{action:"PARTIAL", deliveryForecast, acceptedItemIds[], notFulfilled?: [{itemId, reason?}], note?}` · `{action:"REJECT", reason}`. 400 invalid · 403 not in scope · 409 not `ACTIVE`. |
| `POST /api/pre-order/[id]/cancel` (new) | CLIENT owner of the Pedido. `{ reason? }`. 409 unless `ACTIVE`. |
| `POST /api/pre-order/bulk-action` | kept for compatibility. APPROVE now **requires** `deliveryForecast`. Delegates to the lifecycle service and no longer touches `notes`. |
| `GET /api/pre-order/stats` | adds `partial` and `cancelled` buckets. |

`deliveryForecast` is a `YYYY-MM-DD` string, must not be before today in `America/Sao_Paulo`, and is stored as UTC midnight in `@db.Date`. It is always formatted with `timeZone: "UTC"`.

---

## 3. User stories

**US-01 — Land on the comparison after import (Q6, request item 1)**
- AC1: after a buyer import reaches `COMPLETED`, by either the synchronous response or the polling path, the browser goes to `/client/compare?uploadId=<id>` with no result card in between.
- AC2: the page opens that upload's comparison without a manual "Comparar Preços" click. With `reuse` it creates no second `Comparison` row when the precomputed one is fresh.
- AC3: when `errorRows > 0`, a banner reads "N linha(s) não foram importadas" with an expandable list (row + message). With 0 errors there is no banner.
- AC4: a `FAILED` import stays on the upload page with the existing error. A representative's upload never redirects.

**US-02 — Show/hide suppliers (Q7)**
- AC1: a "Fornecedores (visíveis/total)" menu toggles each supplier column. At least one must stay visible.
- AC2: "Melhor oferta", the green "Menor preço" cell and the "+R$ acima do melhor preço" hint use visible suppliers only.
- AC3: a ticked row whose chosen supplier gets hidden switches to the best visible offer. A row with no visible offer becomes "Sem oferta" and is unticked.
- AC4: visibility is client state only and resets on reload.

**US-03 — Pick items and prices (Q8 · D-4)**
- AC1: the desk opens with **nothing ticked**. Ticking a row selects its best visible offer.
- AC2: clicking another supplier's price selects that supplier and ticks the row. The chosen non-best price shows `ring-primary`.
- AC3: quantity starts at the sheet quantity (≥1, default 1) and is editable (integer ≥1).
- AC4: "Marcar todos" ticks every visible (filtered) row that has a visible offer, each at its best offer. When all are ticked it reads "Desmarcar todos".
- AC5: the submit button reads "Solicitar pedido (N itens)", where N is the number of ticked rows. It is disabled when N = 0.

**US-04 — Products without an offer (Q10)**
- AC1: rows without a visible offer show "Sem oferta", have the checkbox disabled, and sort after rows with an offer. "Buscar manualmente" stays.
- AC2: the header shows "X com oferta · Y sem oferta" for the visible suppliers.
- AC3: the filter offers "Todos / Com oferta / Sem oferta".

**US-05 — Request the Pedidos in one action (Q1')**
- AC1: the summary card lists one line per supplier (name, items, subtotal) under "Serão criados N pedido(s), um por fornecedor".
- AC2: one click on "Solicitar pedido" creates exactly one `PreOrder` per supplier with a ticked item, all `ACTIVE`, in one transaction.
- AC3: the users of each Pedido's representative agency (`PreOrder.representativeId`) get a `PRE_ORDER_CREATED` notification (in-app plus best-effort email).
- AC4: the buyer sees one persistent message: "N pedido(s) enviado(s) — em análise", followed by one line per supplier (name · items · total) and a "Ver meus pedidos" link. The selection is cleared, and each badge in `/client/pre-orders` reads "Em análise".

**US-06 — Representative confirms with a delivery forecast (Q2)**
- AC1: "Confirmar" requires a date of today or later (São Paulo). The note is optional.
- AC2: status becomes "Confirmado", items become `ACCEPTED`, and `respondedAt`, `deliveryForecast` and `responseNote` are stored. The buyer's `notes` are unchanged.
- AC3: the buyer gets an in-app notification containing the date (dd/mm/aaaa). The buyer's detail page shows "Previsão de entrega" and the note.
- AC4: an agency that does not represent the supplier gets 403. A Pedido that is not `ACTIVE` gets 409.

**US-07 — Representative rejects (Q3)**
- AC1: "Recusar" is blocked without a non-blank reason, in the UI and in the API (400).
- AC2: status becomes "Recusado", `rejectionReason` is stored, `notes` is unchanged, and the buyer is notified with the reason.

**US-08 — Partial acceptance (Q4, Q5)**
- AC1: "Confirmar parcialmente" lets the representative choose the delivered items (at least 1 and fewer than all), with an optional reason per non-delivered item and a required date.
- AC2: status becomes "Parcial". Chosen items are `ACCEPTED`; the others are `NOT_FULFILLED` with their reason.
- AC3: the buyer's detail page shows "Não atendido" (+ reason) per item, the date, and "Abrir comparação" (`/client/compare?uploadId=<clientUploadId>`) for ordering again. Nothing is re-routed automatically.

**US-09 — Buyer cancels (Q9)**
- AC1: "Cancelar pedido" is visible to the buyer only while the Pedido is "Em análise". The reason is optional.
- AC2: status becomes "Cancelado", `cancelledAt` and `cancelReason` are set, and the representative agency's users are notified (`PRE_ORDER_CANCELLED`).
- AC3: any status other than `ACTIVE` returns 409, including when the representative answers first.

**US-10 — Consistent vocabulary**
- AC1: lists, details, filters and stat cards in all three areas use Em análise / Confirmado / Recusado / Parcial / Cancelado. "pré-pedido" never appears.
- AC2: forecast dates render as the stored calendar day under `TZ=America/Sao_Paulo`.

---

## 4. Roster

| Tier | Use |
|---|---|
| `opus` | T-1 (migration that later runs on production), T-27 (review) |
| `sonnet` | services, routes, compare desk, detail view, E2E |
| `haiku` | labels, list filters, icon maps, the final gate |

| Agent | Tasks |
|---|---|
| `database-architect` | T-1 |
| `backend-engineer` | T-3, T-4, T-6, T-7, T-8, T-14, T-15, T-18, T-19 |
| `frontend-engineer` | T-2, T-5, T-9, T-10, T-11, T-12, T-13, T-16, T-17, T-20, T-21, T-22, T-23, T-24 |
| `qa-automation-engineer` | T-25, T-26 |
| `code-reviewer` | T-27 |
| `test-engineer` | T-28 |

Skills: `tdd-workflow` (all code tasks), `verification-before-completion` (all), `coding-guidelines` (all), `prisma-expert` + `database-design` (T-1), `api-patterns` + `security-best-practices` (routes), `testing-patterns` (unit), `accessibility` (desk + detail UI), `e2e-testing-patterns` (T-25/T-26), `code-review-checklist` + `offensive-idor` (T-27).

**TDD convention:** every code task writes its test first and sees it fail (RED) before implementing (GREEN). Unit tests use `@/test/prisma-mock` and `@/test/auth-mock`; the reference pattern is `src/app/api/supplier/clients/route.test.ts`. React tests use the jsdom docblock (`/** @vitest-environment jsdom */`), never `setupFiles`; reference `src/components/shared/comparison-table.test.tsx`.

Shortcuts:
- `VT` = `./node_modules/.bin/vitest run`
- `TSC` = `./node_modules/.bin/tsc --noEmit -p .`
- `E2E` = `BASE_URL=http://localhost:3150 ./node_modules/.bin/playwright test --workers=1`
- `LOCALDB` = `L="$(grep '^DATABASE_URL=' .env.local | cut -d= -f2- | tr -d '"')"; DIRECT_URL="$L" DATABASE_URL="$L"`, the **mandatory prefix for every Prisma CLI call**.

---

## 5. Task manifest

### T-1 — Additive schema + versioned migration
- story: US-06..US-10 · wave: 1 · depends_on: []
- model: opus · agent: database-architect · skills: prisma-expert, database-design, verification-before-completion
- files: `prisma/schema.prisma`, `prisma/migrations/20261214120000_pedido_lifecycle/migration.sql`
- done when:
  - the schema has every §2.3 change;
  - the SQL was generated with `LOCALDB ./node_modules/.bin/prisma migrate dev --name pedido_lifecycle --create-only` (if Prisma demands a reset, hand-write the folder instead, per memory `prisma-db-push-gotcha`);
  - the SQL is ordered: enum `ADD VALUE`s → `CREATE TYPE "PreOrderItemStatus"` → `ADD COLUMN`s → backfill `UPDATE`;
  - it was applied with `LOCALDB ./node_modules/.bin/prisma migrate deploy`, and the banner shows `localhost:5435`, never `supabase.com`;
  - `prisma generate` was run explicitly and the dev server on 3150 was restarted;
  - `bun run seed:demo` still runs.
- verify: `LOCALDB ./node_modules/.bin/prisma migrate status` → up to date on localhost:5435. Then `docker exec price-comparison-db psql -U myuser -d price_comparison -c "select count(*) from pre_order_items i join pre_orders p on p.id=i.\"preOrderId\" where p.status='FINALIZED' and i.status<>'ACCEPTED';"` → 0.
- rollback: `LOCALDB ./node_modules/.bin/prisma migrate resolve --rolled-back 20261214120000_pedido_lifecycle` + down SQL (drop the added columns and the new type; enum values added with `ADD VALUE` stay, harmlessly). Never run `migrate reset` without explicit user consent.

### T-2 — Pure desk-selection module
- story: US-02, US-03, US-04 · wave: 1 · depends_on: []
- model: sonnet · agent: frontend-engineer · skills: tdd-workflow, testing-patterns
- files: `src/lib/compare-selection.ts`, `src/lib/compare-selection.test.ts`
- Exports:
  - `initialSelection(rows)`: every row unticked, quantity = sheet quantity when >0, else 1.
  - `bestVisibleOffer(offers, hidden)`: lowest visible price; ties go to the first supplier in alphabetical column order; `null` when none.
  - `toggleRow(sel, row, included, hidden)`: ticks at the best visible offer.
  - `chooseOffer(sel, rowId, supplierId)`: selects the supplier and ticks the row.
  - `markAll(rows, hidden, sel)` / `unmarkAll(sel)`.
  - `reconcileHidden(sel, rows, hidden)`.
  - `sortNoOfferLast(rows, hidden)`, stable.
  - `offerSummary(rows, hidden)` → `{ withOffer, withoutOffer }`.
  - `selectedCount(sel)`.
- done when: ≥12 cases are green, including a tie, a row with all suppliers hidden, hiding the chosen supplier, `markAll` skipping no-offer rows, and nothing ticked initially.
- verify: `VT src/lib/compare-selection.test.ts`

### T-3 — Pure Pedido rules module
- story: US-06..US-09 · wave: 1 · depends_on: []
- model: sonnet · agent: backend-engineer · skills: tdd-workflow, testing-patterns
- files: `src/lib/services/pre-order-rules.ts`, `src/lib/services/pre-order-rules.test.ts`
- Exports:
  - `nextStatus(from, action)` maps CONFIRM→FINALIZED, PARTIAL→PARTIAL, REJECT→REJECTED, CANCEL→CANCELLED. It works only from `ACTIVE`, otherwise it throws `TransitionError`.
  - `validatePartial(itemIds, acceptedIds)` requires 1 ≤ accepted < total and that every id belongs to the Pedido.
  - `acceptedAmount(items)`.
- done when: every (status × action) pair is tested.
- verify: `VT src/lib/services/pre-order-rules.test.ts`

### T-4 — Zod schemas: respond / cancel / bulk-action
- story: US-06..US-09 · wave: 1 · depends_on: []
- model: sonnet · agent: backend-engineer · skills: tdd-workflow, security-best-practices
- files: `src/lib/validations/pre-order.ts`, `src/lib/validations/pre-order.test.ts`
- Schemas:
  - `respondPreOrderSchema` is a union discriminated on `action`.
  - `deliveryForecast` matches `^\d{4}-\d{2}-\d{2}$`, is a real calendar date, and is ≥ today in `America/Sao_Paulo` (injectable `today()`).
  - REJECT `reason` is trimmed, 1–1000 characters.
  - `note`, `notFulfilled[].reason` and the cancel `reason` are optional, ≤1000.
  - `cancelPreOrderSchema`.
  - `bulkActionSchema` moves here from the route, with `superRefine`: APPROVE requires `deliveryForecast`, REJECT requires `notes`.
  - The existing schemas are unchanged.
- done when: the tests cover yesterday, today, tomorrow, `2026-02-30`, a blank reason, and APPROVE without a date.
- verify: `VT src/lib/validations/pre-order.test.ts`

### T-5 — Shared status vocabulary + date formatter
- story: US-10 · wave: 1 · depends_on: []
- model: haiku · agent: frontend-engineer · skills: tdd-workflow
- files: `src/lib/pre-order-status.ts`, `src/lib/pre-order-status.test.ts`
- Contents:
  - Labels: ACTIVE "Em análise", FINALIZED "Confirmado", REJECTED "Recusado", PARTIAL "Parcial", CANCELLED "Cancelado", EXPIRED "Expirado".
  - Badge classes (design tokens only, no orange): ACTIVE `bg-primary/10 text-primary`; FINALIZED `bg-success/10 text-success`; REJECTED `bg-destructive/10 text-destructive`; PARTIAL `bg-warning/10 text-warning`; CANCELLED and EXPIRED `bg-muted text-muted-foreground`.
  - Item labels: ACCEPTED "Atendido", NOT_FULFILLED "Não atendido".
  - `formatForecast(isoDate)` formats with `timeZone: "UTC"`.
- done when: `formatForecast("2026-12-20")` returns "20/12/2026" under São Paulo time, and no label contains "pré-pedido".
- verify: `TZ=America/Sao_Paulo VT src/lib/pre-order-status.test.ts`

### T-6 — Create batch: notify the representative agency + per-supplier summary
- story: US-05 · wave: 2 · depends_on: []
- model: sonnet · agent: backend-engineer · skills: tdd-workflow, security-best-practices
- files: `src/lib/services/pre-order-service.ts`, `src/lib/services/pre-order-service.test.ts` (new), `src/app/api/pre-order/create-batch/route.ts`
- Changes:
  - Fix the notification recipient in `createPreOrdersBatch` (`:272-280`) and `createPreOrder` (`:143-149`): notify `representativeId` (the carteira agency), not `supplierId`. The message becomes "<cliente> enviou um pedido para <fornecedor> — em análise".
  - The private `createNotification` becomes `static notifyCompany` (same body), and its email whitelist gains the two new types.
  - `createPreOrdersBatch` returns `{ id, supplierId, supplierName, itemCount, totalAmount }[]` (include `supplier: { select: { name } }` in the create). The route responds with `{ success, preOrderIds, preOrders }`.
  - The transaction and the per-supplier grouping are unchanged.
- done when: the prismaMock tests show that 2 supplier groups create 2 Pedidos and that `notification.createMany` targets the users of the **representative** company. A group without a carteira throws and creates nothing. The route returns `preOrders` with names and counts.
- verify: `VT src/lib/services/pre-order-service.test.ts && TSC`

### T-7 — GET `/api/pre-order/[id]`: lifecycle fields
- story: US-06..US-09 · wave: 2 · depends_on: [T-1, T-3]
- model: sonnet · agent: backend-engineer · skills: tdd-workflow
- files: `src/app/api/pre-order/[id]/route.ts`, `src/app/api/pre-order/[id]/route.test.ts` (new)
- Changes: include `representative { id, name }` and `comparison.clientUploadId`, and return the §2.5 fields. `deliveryForecast` is serialized as `toISOString().slice(0,10)`, and `acceptedAmount` comes from `pre-order-rules`. Authorization is unchanged.
- done when: the tests show the fields are present, and that the existing 403 paths (another client, an unrepresented supplier) still hold.
- verify: `VT "src/app/api/pre-order/\[id\]/route.test.ts"`

### T-8 — Comparison freshness reuse
- story: US-01 · wave: 2 · depends_on: []
- model: sonnet · agent: backend-engineer · skills: tdd-workflow, prisma-expert
- files: `src/lib/services/optimized-product-matcher.ts`, `src/lib/services/comparison-freshness.test.ts` (new), `src/app/api/comparison/create/route.ts`
- Changes:
  - Add the pure `isComparisonFresh(createdAt, latestSupplierListAt, latestCarteiraLinkAt)`.
  - Add `static getOrCreateCurrentComparison(uploadId, clientId)`. It finds the latest comparison by `clientUploadId` + `clientId`, and the max `processedAt` of active `SUPPLIER_PRODUCTS` uploads of carteira suppliers plus the max `SupplierClient.createdAt`. It reuses the comparison when fresh and otherwise calls `createComparison`.
  - The route's Zod schema gains `reuse: z.boolean().optional()`.
- done when: three freshness cases pass, and `reuse:true` with a fresh comparison never calls `comparison.create`.
- verify: `VT src/lib/services/comparison-freshness.test.ts && TSC`

### T-9 — ComparisonTable: "Sem oferta" copy
- story: US-04 · wave: 2 · depends_on: []
- model: haiku · agent: frontend-engineer · skills: tdd-workflow, accessibility
- files: `src/components/shared/comparison-table.tsx`, `src/components/shared/comparison-table.test.tsx`
- Changes: the unmatched label becomes "Sem oferta". `bestPrice` and `unmatched` stay props, now computed by the caller.
- done when: the test asserts "Sem oferta" and a disabled checkbox.
- verify: `VT src/components/shared/comparison-table.test.tsx`

### T-10 — Upload: redirect the buyer to the comparison
- story: US-01 · wave: 2 · depends_on: []
- model: sonnet · agent: frontend-engineer · skills: tdd-workflow
- files: `src/app/client/upload/upload-client.tsx`, `src/app/client/upload/upload-client.test.tsx` (new)
- Changes: when `user.area === "CLIENT"` and the upload completed (sync `result.data` at `:149-152`, or `tracked.status === "COMPLETED"` at `:85-95`), call `router.replace(\`/client/compare?uploadId=${id}\`)`. The FAILED and representative paths are unchanged.
- done when: the tests show the CLIENT sync path calls `replace` with the URL and a REPRESENTATIVE upload does not.
- verify: `VT src/app/client/upload/upload-client.test.tsx`

### T-11 — Compare page: accept `uploadId`
- story: US-01 · wave: 2 · depends_on: []
- model: haiku · agent: frontend-engineer · skills: verification-before-completion
- files: `src/app/client/compare/page.tsx`
- Changes: `searchParams: Promise<…>` (Next 16; see `node_modules/next/dist/docs/app/api-reference/file-conventions/page.md`). Read `uploadId` as a string only and pass it as the optional `initialUploadId` prop.
- done when: `TSC` is clean.
- verify: `TSC`

### T-12 — Import-errors banner component
- story: US-01 · wave: 2 · depends_on: []
- model: sonnet · agent: frontend-engineer · skills: tdd-workflow, accessibility
- files: `src/app/client/compare/import-errors-banner.tsx` (new), `src/app/client/compare/import-errors-banner.test.tsx`
- Behavior: `ImportErrorsBanner({ uploadId })` fetches `/api/upload/${uploadId}/detail`. When `errorRows > 0` it renders a destructive `Alert` "N linha(s) não foram importadas" with a `Collapsible` list "Linha {row}: {error}", plus "+K não listadas" when `errorRows > errors.length`. Otherwise it renders nothing.
- done when: 0 errors render nothing and 3 errors render 3 lines.
- verify: `VT src/app/client/compare/import-errors-banner.test.tsx`

### T-13 — Supplier visibility menu component
- story: US-02 · wave: 2 · depends_on: []
- model: sonnet · agent: frontend-engineer · skills: tdd-workflow, accessibility
- files: `src/app/client/compare/supplier-visibility-menu.tsx` (new), `src/app/client/compare/supplier-visibility-menu.test.tsx`
- Behavior: `SupplierVisibilityMenu({ suppliers, hidden, onChange })` uses shadcn `DropdownMenu` + `DropdownMenuCheckboxItem`. The trigger reads "Fornecedores (v/t)", and the last visible supplier cannot be unchecked.
- done when: toggling calls `onChange` with the new Set and the last visible item is disabled.
- verify: `VT src/app/client/compare/supplier-visibility-menu.test.tsx`

### T-14 — Stats buckets
- story: US-10 · wave: 2 · depends_on: [T-1]
- model: haiku · agent: backend-engineer · skills: tdd-workflow
- files: `src/app/api/pre-order/stats/route.ts`, `src/app/api/pre-order/stats/route.test.ts` (new)
- Changes: add `partial` and `cancelled` to the `groupBy` mapping (`:48-50`). Existing keys are unchanged.
- done when: the test returns all 5 buckets.
- verify: `VT src/app/api/pre-order/stats/`

### T-17 — Pedido table types + labels
- story: US-10 · wave: 2 · depends_on: [T-5]
- model: haiku · agent: frontend-engineer · skills: verification-before-completion
- files: `src/components/shared/pre-order-table.tsx`
- Changes: `PreOrderStatus` adds `PARTIAL | CANCELLED`, and `PRE_ORDER_STATUS` is built from `src/lib/pre-order-status.ts`.
- done when: `TSC` is clean.
- verify: `TSC`

### T-15 — Lifecycle service: respond + cancel
- story: US-06..US-09 · wave: 3 · depends_on: [T-1, T-3, T-4, T-6]
- model: sonnet · agent: backend-engineer · skills: tdd-workflow, prisma-expert, security-best-practices
- files: `src/lib/services/pre-order-lifecycle.ts` (new), `src/lib/services/pre-order-lifecycle.test.ts` (new)
- `respond(preOrderId, representedSupplierIds, input)`:
  - Loads the Pedido and its items. It throws `ForbiddenError` unless `supplierId ∈ representedSupplierIds` (D-3).
  - Calls `nextStatus`, then in one `$transaction`:
    - conditional `preOrder.updateMany({ where:{ id, status:"ACTIVE" }, data:{ status, respondedAt, deliveryForecast, responseNote, rejectionReason } })`, where `count !== 1` raises `TransitionError`;
    - item updates (CONFIRM: all ACCEPTED; PARTIAL: ACCEPTED or NOT_FULFILLED + reason).
  - After commit, `PreOrderService.notifyCompany(clientId, …)`:
    - CONFIRM: `PRE_ORDER_APPROVED`, "Pedido confirmado", "<fornecedor> — previsão de entrega dd/mm/aaaa".
    - PARTIAL: `PRE_ORDER_PARTIAL`, "Pedido confirmado parcialmente", with the date and the count of not-fulfilled items.
    - REJECT: `PRE_ORDER_REJECTED`, "Pedido recusado", with the reason.
- `cancel(preOrderId, clientCompanyId, reason?)`: requires ownership, does the same conditional update to CANCELLED with `cancelledAt` and `cancelReason`, then notifies `representativeId` with `PRE_ORDER_CANCELLED`.
- `notes` is never written.
- done when: the tests cover each action's writes, Forbidden, a lost race (`count 0`), that no `notes` key appears in any update, and the notification target and the formatted date in the text.
- verify: `VT src/lib/services/pre-order-lifecycle.test.ts`

### T-16 — Compare desk: auto-load, banner, visibility, selection, Sem oferta
- story: US-01..US-04 · wave: 3 · depends_on: [T-2, T-8, T-9, T-11, T-12, T-13]
- model: sonnet · agent: frontend-engineer · skills: tdd-workflow, react-performance, accessibility
- files: `src/app/client/compare/compare-client.tsx`, `src/app/client/compare/compare-client.test.tsx` (new)
- Changes:
  - Accept `initialUploadId`. On mount, preselect it and call `createComparison` with `reuse: true`; the manual select and button stay.
  - Render `<ImportErrorsBanner>` when `initialUploadId` is set.
  - Add a `hidden` Set state and `<SupplierVisibilityMenu>`.
  - Pass the visible suppliers to `ComparisonTable`. Row `bestPrice` and `unmatched` come from `bestVisibleOffer`, and rows go through `sortNoOfferLast`.
  - `initSelections` → `initialSelection` (nothing ticked, D-4, replacing `:178-182`).
  - Selection handlers use `toggleRow`, `chooseOffer` and the quantity patch, with `reconcileHidden` on every `hidden` change.
  - Add "Marcar todos" / "Desmarcar todos" and the "X com oferta · Y sem oferta" summary.
  - Filter labels become "Com oferta" / "Sem oferta".
  - Manual match and the AI parecer are unchanged.
- done when: a jsdom test with 3 rows and 2 suppliers shows nothing ticked initially, that hiding the winner moves "Melhor oferta", that "Marcar todos" ticks only rows with an offer, and that the no-offer row renders last.
- verify: `VT src/app/client/compare/ && TSC`

### T-21 — Representative response panel
- story: US-06, US-07, US-08 · wave: 3 · depends_on: [T-5]
- model: sonnet · agent: frontend-engineer · skills: tdd-workflow, accessibility
- files: `src/components/shared/pre-order-response-panel.tsx` (new), `src/components/shared/pre-order-response-panel.test.tsx`
- Behavior: `PreOrderResponsePanel({ preOrderId, items, onDone })` has three modes.
  - **Confirmar**: date picker (`Popover` + `Calendar` single mode, same pattern as `src/components/ui/date-range-picker.tsx`, past days disabled) plus an optional "Observação".
  - **Confirmar parcialmente**: a checkbox per item (default all checked). Every unchecked item shows an optional "Motivo". The date is required, and submit stays disabled unless 1 ≤ checked < total.
  - **Recusar**: required "Motivo da recusa"; submit disabled while blank.
  - It POSTs `/api/pre-order/${id}/respond` and shows server errors as a toast.
- done when: the tests cover each disabled state and the request body of each action.
- verify: `VT src/components/shared/pre-order-response-panel.test.tsx`

### T-22 — Buyer cancel panel
- story: US-09 · wave: 3 · depends_on: []
- model: haiku · agent: frontend-engineer · skills: tdd-workflow
- files: `src/components/shared/pre-order-cancel-panel.tsx` (new), `src/components/shared/pre-order-cancel-panel.test.tsx`
- Behavior: "Cancelar pedido" opens an `AlertDialog` with an optional reason, POSTs `/api/pre-order/${id}/cancel`, and then calls `onDone`.
- done when: the test asserts the request body and the `onDone` call.
- verify: `VT src/components/shared/pre-order-cancel-panel.test.tsx`

### T-18 — Routes: respond + cancel
- story: US-06..US-09 · wave: 4 · depends_on: [T-15]
- model: sonnet · agent: backend-engineer · skills: tdd-workflow, api-patterns, security-best-practices
- files: `src/app/api/pre-order/[id]/respond/route.ts` (new; leave `route.ts.bak` alone), `src/app/api/pre-order/[id]/respond/route.test.ts`, `src/app/api/pre-order/[id]/cancel/route.ts` (new), `src/app/api/pre-order/[id]/cancel/route.test.ts`
- Behavior:
  - respond: `requireAuth(["REPRESENTATIVE"])` + `getRepresentedSupplierIds`.
  - cancel: `requireAuth(["CLIENT"])` + `user.company.id`.
  - Validation errors return 400, `ForbiddenError` 403, `TransitionError` 409, and anything else a generic 500 (server log, no PII).
- done when: each route has tests for 400, 403, 409, 200 and the wrong area.
- verify: `VT src/app/api/pre-order/`

### T-19 — bulk-action: delegate, forecast required, stop overwriting notes
- story: US-06, US-07 · wave: 4 · depends_on: [T-4, T-15]
- model: sonnet · agent: backend-engineer · skills: tdd-workflow
- files: `src/app/api/pre-order/bulk-action/route.ts`, `src/app/api/pre-order/bulk-action/route.test.ts` (new), `scripts/verify-cycle.cjs` (the payload at `:90` gains `deliveryForecast` = tomorrow)
- Changes: use `bulkActionSchema` from T-4, then loop `respond()` per id (APPROVE→CONFIRM, REJECT→REJECT with `notes` as the reason). Keep the response `{ message, updatedCount }`. Remove the inline client notifications (lifecycle owns them).
- done when: APPROVE without a date returns 400, APPROVE with a date returns 200 + `updatedCount`, and REJECT leaves `notes` untouched.
- verify: `VT src/app/api/pre-order/bulk-action/ && node scripts/verify-cycle.cjs` (step 6 prints `FINALIZED`)

### T-20 — Compare desk: "Solicitar pedido (N itens)" + per-supplier "em análise" message
- story: US-03, US-05 · wave: 4 · depends_on: [T-6, T-16]
- model: sonnet · agent: frontend-engineer · skills: tdd-workflow, accessibility
- files: `src/app/client/compare/compare-client.tsx`, `src/app/client/compare/compare-client.test.tsx`
- Changes:
  - The card subtitle reads "Serão criados N pedido(s), um por fornecedor". The button reads "Solicitar pedido (N itens)" using `selectedCount`, and is disabled at 0.
  - On success, replace the confirm card with a persistent success `Alert` (success tokens): "N pedido(s) enviado(s) — em análise", one line per `preOrders[]` entry ("<fornecedor> · X itens · R$"), and a link "Ver meus pedidos" to `/client/pre-orders`.
  - Clear the selection.
  - The request payload is unchanged.
- done when: the test shows the button count, 2 suppliers producing an Alert with 2 lines after a mocked success, and the selection reset.
- verify: `VT src/app/client/compare/compare-client.test.tsx`

### T-23 — Pedido detail view: forecast, reasons, item status, panels
- story: US-06..US-09 · wave: 5 · depends_on: [T-7, T-17, T-21, T-22]
- model: sonnet · agent: frontend-engineer · skills: tdd-workflow, accessibility
- files: `src/components/shared/pre-order-detail-view.tsx`, `src/app/client/pre-orders/[id]/page.tsx`
- Changes:
  - The summary adds "Representante", "Previsão de entrega" (`formatForecast`), "Observação do representante", "Motivo da recusa", "Motivo do cancelamento", and "Total atendido" for PARTIAL.
  - The items table adds "Situação" (Atendido / Não atendido + reason) for FINALIZED and PARTIAL.
  - For PARTIAL the buyer sees an "Abrir comparação" link to `/client/compare?uploadId=<clientUploadId>`.
  - `canRespond && ACTIVE` renders `PreOrderResponsePanel`, replacing the Aprovar/Rejeitar block at `:265-316`.
  - A new prop `canCancel && ACTIVE` renders `PreOrderCancelPanel`, and the client page passes `canCancel`.
  - `onDone` refetches the Pedido instead of navigating away.
- done when: `TSC` is clean and the view renders all 5 statuses (covered by T-25).
- verify: `TSC && VT src/components/shared/`

### T-24 — Lists, filters, stat cards, notification icons
- story: US-10 · wave: 5 · depends_on: [T-14, T-17]
- model: haiku · agent: frontend-engineer · skills: verification-before-completion
- files: `src/app/client/pre-orders/pre-orders-client.tsx`, `src/app/supplier/pre-orders/pre-orders-client.tsx`, `src/app/admin/pre-orders/pre-orders-client.tsx`, `src/app/client/notifications/notifications-client.tsx`, `src/app/supplier/notifications/notifications-client.tsx`
- Changes:
  - Status `SelectItem`s become Em análise / Confirmado / Recusado / Parcial / Cancelado.
  - Stat-card titles become "Em análise / Confirmados / Recusados" (same keys).
  - `ICONS` gains `PRE_ORDER_PARTIAL` (CheckCircle2) and `PRE_ORDER_CANCELLED` (XCircle), and the supplier map gains `PRE_ORDER_CREATED` (ShoppingCart).
  - No layout or style change.
- done when: `TSC` is clean, and `grep -rn "Pendente\|Aprovado\|Rejeitado" src/app/*/pre-orders src/components/shared/pre-order-*` has no Pedido-status hits.
- verify: `TSC`

### T-25 — E2E: import → comparison → Pedidos → responses
- story: US-01..US-09 · wave: 6 · depends_on: [T-10, T-16, T-18, T-19, T-20, T-23, T-24]
- model: sonnet · agent: qa-automation-engineer · skills: e2e-testing-patterns, verification-before-completion
- files: `e2e/import-to-order.spec.ts` (new), `e2e/fixtures/compra-pedido.csv` (new: rows that match ≥2 demo suppliers, 1 row with no offer, 1 invalid row)
- Scenarios (demo seed; `comprador@demo.com` / `representante@demo.com`; tag created Pedidos with the run marker from `e2e/run-marker.ts`):
  1. `setInputFiles` lands on `/client/compare?uploadId=`, the banner shows 1 error, the summary shows "· 1 sem oferta", and nothing is ticked.
  2. Hiding the cheapest supplier changes "Melhor oferta".
  3. "Marcar todos", edit one quantity, then the button reads "Solicitar pedido (N itens)". Clicking it returns `preOrders.length` equal to the supplier count, and the Alert lists each supplier with "em análise".
  4. The representative gets a `PRE_ORDER_CREATED` notification, opens Pedido A, and confirms with tomorrow's date. The buyer's detail shows "Confirmado" + dd/mm/aaaa and a notification.
  5. On Pedido B, "Recusar" is disabled with a blank reason. After entering a reason the buyer sees "Recusado" and the reason, and their `notes` are still intact.
  6. A partial response on a Pedido with ≥2 items shows "Parcial", "Não atendido" and "Abrir comparação".
  7. The buyer cancels a fresh Pedido ("Cancelado"). A later API respond returns 409; a respond by an agency that does not represent the supplier returns 403.
- done when: the spec passes twice in a row and `bun run e2e:cleanup` leaves nothing orphaned.
- verify: `E2E e2e/import-to-order.spec.ts`

### T-26 — Update existing specs (requirement change)
- story: US-03, US-10 · wave: 6 · depends_on: [T-19, T-20, T-23, T-24]
- model: sonnet · agent: qa-automation-engineer · skills: e2e-testing-patterns
- files: `e2e/business-flow.spec.ts`, `e2e/business-flow-deep.spec.ts`, `e2e/pre-orders-standard.spec.ts`
- Changes:
  - `/Pendente/` → `/Em análise/`; "Aprovar" → "Confirmar" + date; "Rejeitar" → "Recusar" + reason; "confirmar pedido" → "Solicitar pedido".
  - `business-flow-deep` (`readGroupCount`, the supplier select around `:42` and `:182`) ticks rows explicitly (D-4).
  - The expected final status stays `FINALIZED`.
  - No other assertion is weakened (HANDOFF REVISION allows exactly this change).
- done when: the three specs are green.
- verify: `E2E e2e/business-flow.spec.ts e2e/business-flow-deep.spec.ts e2e/pre-orders-standard.spec.ts`

### T-27 — Adversarial review
- story: all · wave: 7 · depends_on: [T-25, T-26]
- model: opus · agent: code-reviewer · skills: code-review-checklist, offensive-idor, security-best-practices
- files: diff `main..HEAD`
- Checklist:
  - IDOR on `[id]`, respond, cancel and bulk-action (cross-client, unrepresented supplier).
  - The conditional-update race.
  - Forecast timezone.
  - `notes` never written by the lifecycle.
  - The notification reaches agency users.
  - No "pré-pedido" on screen; no orange; shadcn shadows only.
  - The migration is purely additive and safe on prod data.
  - No `export default` in new files.
- done when: findings are fixed or explicitly waived by the user.
- verify: the review report has 0 open HIGH findings.

### T-28 — Full verification gate
- story: all · wave: 8 · depends_on: [T-27]
- model: haiku · agent: test-engineer · skills: verification-before-completion
- files: none
- done when: every command exits 0, and screenshots of `/client/compare` and `/supplier/pre-orders/<id>` at 375 / 1366 / 1536 px show no page-level horizontal overflow.
- verify: `VT && TSC && ./node_modules/.bin/biome check && bun run build && E2E && node scripts/verify-cycle.cjs`

---

## 6. Waves

| Wave | Tasks (parallel within the wave) | Gate to the next wave |
|---|---|---|
| 1 | T-1, T-2, T-3, T-4, T-5 | migration applied locally (localhost:5435) + `generate` + dev restarted; 4 unit suites green |
| 2 | T-6, T-7, T-8, T-9, T-10, T-11, T-12, T-13, T-14, T-17 | `VT && TSC` |
| 3 | T-15, T-16, T-21, T-22 | `VT && TSC` |
| 4 | T-18, T-19, T-20 | `VT && TSC` |
| 5 | T-23, T-24 | `VT && TSC`; manual smoke on 3150 |
| 6 | T-25, T-26 | E2E green (`--workers=1`, a shared DB) |
| 7 | T-27 | 0 open HIGH findings |
| 8 | T-28 | everything green → ask before commit/push to `main` + `dev` |

No two tasks in a wave edit the same file. `compare-client.tsx` is edited in T-16 (wave 3) and then T-20 (wave 4); `pre-order-service.ts` only in T-6. Task ids are not renumbered from the previous draft (T-17, T-21 and T-22 run before their numeric neighbours on purpose). Autonomy: checkpoint after each wave.

**28 tasks · 8 waves.**

---

## 7. Risks & rollback · Out of scope · Verification

### Risks & mitigations
- **The Prisma CLI defaults to production Supabase** (`prisma.config.ts` + `.env:39`). Every CLI call carries `LOCALDB`, and T-1 checks the banner for `localhost:5435`.
- **Pushing `main` runs `prisma migrate deploy` on production** (Vercel build). The migration is additive, and its only data write is the item-status backfill. Ask the user before pushing (memory: local-first).
- **Enum `ADD VALUE` inside a transaction:** the new `PreOrderStatus` / `NotificationType` values are not used in the same migration. The backfill uses only the new `PreOrderItemStatus` type, so it is safe.
- **Stale Prisma client after generate:** restart `bun run dev` on 3150 after T-1.
- **Forecast off by one day:** stored as `@db.Date`, formatted in UTC (T-5), validated against the São Paulo "today" (T-4).
- **Dashboards ignore the new statuses:** confirmed-value sums filter `FINALIZED` (`dashboard-insights.ts:318, 326`), so Parcial Pedidos do not count as GMV, and Cancelado is excluded everywhere. Nothing crashes. The open decision on this is listed under Out of scope.
- **Co-representing agencies (D-3):** visibility and the right to respond stay "any agency representing the supplier". The new-Pedido and cancel notifications go only to the carteira owner (`representativeId`). Whichever agency answers first wins, and the other gets 409.
- **Upload polling path:** if `tracked.status` reaches COMPLETED before the precompute finishes, `reuse` recomputes (it is idempotent, just slower). No data risk.

Rollback: revert by wave, UI first and backend last. The schema rollback is T-1's procedure and runs only after the code that uses the new columns has been reverted.

### Out of scope
- Any change to the PreOrder↔supplier relation, representative scoping, or dashboards (Q1', D-3).
- **Open, needs user input:** whether dashboards should count "Parcial" as confirmed value (default: unchanged, so excluded).
- Automatic re-routing of non-fulfilled items (Q5). Editing a sent Pedido. Per-item forecast dates (Q2).
- Persisting supplier visibility (Q7).
- Removing the dead `respondToPreOrder` / `getPreOrder` / `.bak` files (RULES §9).
- Pre-existing issues to report, not fix:
  - `src/app/api/supplier/dashboard/route.ts` filters `supplierId: companyId` with the agency id.
  - Hardcoded `bg-green-100 text-green-600` (`compare-client.tsx:566-573`) and `text-emerald-600` (`pre-order-detail-view.tsx:181`).
- Deploy, CI, Vercel env.

### Verification (Definition of Done)
- [ ] `./node_modules/.bin/vitest run` — all green (baseline 241+ tests plus the new ones)
- [ ] `./node_modules/.bin/tsc --noEmit -p .` — clean
- [ ] `./node_modules/.bin/biome check` — clean
- [ ] `bun run build` — succeeds
- [ ] `BASE_URL=http://localhost:3150 ./node_modules/.bin/playwright test --workers=1` — all green, including `import-to-order.spec.ts`
- [ ] `node scripts/verify-cycle.cjs` — `status final: FINALIZED`
- [ ] Authenticated negative checks (minted JWT): unrepresented agency → 403 on `[id]`, `respond`, `bulk-action`; cancel after confirm → 409; respond after cancel → 409
- [ ] A representative agency user receives `PRE_ORDER_CREATED` (DB row in `notifications` for a REPRESENTATIVE-company user)
- [ ] Responsive check of `/client/compare` and the Pedido detail at 375 / 1366 / 1536 px (RULES §3)
- [ ] `tasks/lessons.md` updated (forecast UTC gotcha, Prisma CLI env override, notification recipient fix)
- [ ] Only with the user's approval: commit and push `main` + `dev`

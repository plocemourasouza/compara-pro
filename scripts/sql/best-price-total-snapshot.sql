-- Safety net for migration 20261226120000_backfill_comparison_best_price_total.
-- Run by hand, in this order. Nothing here runs automatically.
--
-- Why: the migration rewrites "comparisons"."bestPriceTotal" from a sum of unit
-- prices to SUM(best unit price x requested quantity). The old values cannot be
-- recomputed afterwards, so copy them first.

-- 1. BEFORE the deploy: copy the current values. Running it twice is harmless:
--    the second run finds the table and copies nothing.
CREATE TABLE IF NOT EXISTS "_snapshot_comparisons_best_price_total" AS
SELECT "id", "bestPriceTotal", now() AS "copiedAt"
FROM "comparisons";

-- 2. OPTIONAL, before the deploy: how many rows the migration will change.
--    Read-only.
SELECT count(*) AS rows_that_will_change
FROM "comparisons" AS c
JOIN (
    SELECT
        cm."comparisonId",
        SUM(
            cm."bestPrice"
            * CASE WHEN up."quantity" > 0 THEN up."quantity" ELSE 1 END
        ) AS total
    FROM "comparison_matches" AS cm
    JOIN "uploaded_products" AS up ON up."id" = cm."clientProductId"
    WHERE cm."bestPrice" IS NOT NULL
    GROUP BY cm."comparisonId"
) AS t ON t."comparisonId" = c."id"
WHERE c."bestPriceTotal" IS DISTINCT FROM t.total;

-- 3. AFTER the deploy is serving: run the UPDATE from the migration file once
--    more. A comparison created by the old code while the build was running
--    keeps the old value until then. The UPDATE changes only rows that differ.

-- 4. ROLLBACK, only if the new totals must be undone (also revert the code,
--    otherwise new comparisons keep the new rule). Comparisons created after
--    step 1 are not in the copy and stay as they are.
-- UPDATE "comparisons" AS c
-- SET "bestPriceTotal" = s."bestPriceTotal"
-- FROM "_snapshot_comparisons_best_price_total" AS s
-- WHERE c."id" = s."id"
--   AND c."bestPriceTotal" IS DISTINCT FROM s."bestPriceTotal";

-- 5. CLEANUP, once the new totals are accepted: remove the copy table
--    "_snapshot_comparisons_best_price_total" by hand.

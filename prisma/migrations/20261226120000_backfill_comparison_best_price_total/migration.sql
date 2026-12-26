-- DATA BACKFILL (no schema change).
-- "comparisons"."bestPriceTotal" was stored as a sum of UNIT prices. It now means
-- SUM(best unit price x requested quantity); missing or non-positive quantity
-- counts as 1. Recomputed from the stored matches, so it is safe to run again.
-- Comparisons with no priced match are left untouched.
UPDATE "comparisons" AS c
SET "bestPriceTotal" = t.total
FROM (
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
) AS t
WHERE c."id" = t."comparisonId"
  AND c."bestPriceTotal" IS DISTINCT FROM t.total;

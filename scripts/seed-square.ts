/**
 * Seeds the Square SANDBOX with the cafe catalog and resets stock to the
 * starting counts in seed/catalog.ts. Safe to re-run: existing objects are
 * updated in place, never duplicated.
 *
 *   npm run seed:square            seed catalog + reset stock
 *   npm run seed:square -- --dry   print what would be sent, call nothing
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import type { Square } from "square";
import { SquareError } from "square";
import { CAFE_CATALOG } from "../seed/catalog";
import { createSandboxClient, resolveLocation } from "../src/square/client";
import { buildCatalogObjects, buildStartingCounts, mapVariationIdsBySku } from "../src/square/seed-builder";

const dryRun = process.argv.includes("--dry");

async function main() {
  const variationCount = CAFE_CATALOG.reduce((n, item) => n + item.variations.length, 0);

  if (dryRun) {
    const objects = buildCatalogObjects(CAFE_CATALOG, [], "USD");
    console.log(`Dry run: would upsert ${objects.length} objects (${CAFE_CATALOG.length} items, ${variationCount} variations).`);
    for (const item of CAFE_CATALOG) {
      for (const variation of item.variations) {
        console.log(`  ${variation.sku.padEnd(14)} ${item.name} (${variation.name}): stock ${variation.startingStock}`);
      }
    }
    return;
  }

  const client = createSandboxClient();
  const location = await resolveLocation(client);
  console.log(`Sandbox location ${location.id} (${location.currency})`);

  // 1. Read what is already there so a re-run updates instead of duplicating.
  const existing: Square.CatalogObject[] = [];
  for await (const obj of await client.catalog.list({ types: "ITEM,CATEGORY" })) existing.push(obj);

  // 2. Upsert categories, items and variations in one batch.
  const objects = buildCatalogObjects(CAFE_CATALOG, existing, location.currency);
  const upsert = await client.catalog.batchUpsert({
    idempotencyKey: randomUUID(),
    batches: [{ objects }],
  });
  if (upsert.errors?.length) throw new Error(`Catalog upsert failed: ${JSON.stringify(upsert.errors)}`);
  const variationIdBySku = mapVariationIdsBySku(upsert.objects ?? []);
  console.log(`Upserted ${CAFE_CATALOG.length} items, ${variationIdBySku.size} variations.`);

  // 3. Reset stock to the starting counts.
  const changes = buildStartingCounts(CAFE_CATALOG, variationIdBySku, location.id, new Date().toISOString());
  const counts = await client.inventory.batchCreateChanges({
    idempotencyKey: randomUUID(),
    changes,
    ignoreUnchangedCounts: false,
  });
  if (counts.errors?.length) throw new Error(`Inventory reset failed: ${JSON.stringify(counts.errors)}`);
  console.log(`Set starting stock for ${changes.length} variations.`);

  // 4. Read counts back from Square as proof.
  const stockById = new Map<string, string>();
  const page = await client.inventory.batchGetCounts({
    catalogObjectIds: [...variationIdBySku.values()],
    locationIds: [location.id],
    states: ["IN_STOCK"],
  });
  for await (const count of page) {
    if (count.catalogObjectId) stockById.set(count.catalogObjectId, count.quantity ?? "?");
  }
  console.log("\nSKU            Stock  Item");
  for (const item of CAFE_CATALOG) {
    for (const variation of item.variations) {
      const stock = stockById.get(variationIdBySku.get(variation.sku) ?? "") ?? "?";
      console.log(`${variation.sku.padEnd(14)} ${stock.padStart(5)}  ${item.name} (${variation.name})`);
    }
  }
}

main().catch((err) => {
  if (err instanceof SquareError) {
    console.error(`Square API error ${err.statusCode}:`, JSON.stringify(err.errors, null, 2));
  } else {
    console.error(err instanceof Error ? err.message : err);
  }
  process.exit(1);
});

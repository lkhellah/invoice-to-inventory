import { anthropicModelClient, type ModelClient } from "../agent/loop";
import { Store } from "../db/store";
import { SquareCatalog } from "../square/catalog";
import { createSandboxClient, resolveLocation } from "../square/client";
import type { CatalogPort } from "../types";

/**
 * Process-wide singletons for the web app. Kept on globalThis so Next's dev
 * hot reload does not open a second SQLite connection.
 */
interface Deps {
  store: Store;
  catalog: CatalogPort;
  model: ModelClient;
}

const holder = globalThis as unknown as { __invoiceDeps?: Promise<Deps> };

export function getDeps(): Promise<Deps> {
  holder.__invoiceDeps ??= (async () => {
    const store = new Store(process.env.DATABASE_PATH || "./data/app.db");
    const square = createSandboxClient();
    const location = await resolveLocation(square);
    return { store, catalog: new SquareCatalog(square, location.id), model: anthropicModelClient() };
  })().catch((err) => {
    holder.__invoiceDeps = undefined; // let the next request retry, e.g. after fixing .env
    throw err;
  });
  return holder.__invoiceDeps;
}

/** JSON error response with the message a person can act on. */
export function errorResponse(err: unknown, status = 500) {
  return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status });
}

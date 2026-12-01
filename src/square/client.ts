import { SquareClient, SquareEnvironment } from "square";

/**
 * The only place a Square client is constructed. The environment is hard-wired
 * to the sandbox host and is not configurable, so no env var or code path can
 * point this app at a production seller account.
 */
export function createSandboxClient(token = process.env.SQUARE_SANDBOX_ACCESS_TOKEN): SquareClient {
  if (!token) {
    throw new Error("SQUARE_SANDBOX_ACCESS_TOKEN is not set. Copy .env.example to .env and add your sandbox token.");
  }
  return new SquareClient({ token, environment: SquareEnvironment.Sandbox });
}

/** Uses SQUARE_LOCATION_ID if set, otherwise the first active sandbox location. */
export async function resolveLocation(client: SquareClient): Promise<{ id: string; currency: string }> {
  const { locations = [] } = await client.locations.list();
  const wanted = process.env.SQUARE_LOCATION_ID;
  const location = wanted ? locations.find((l) => l.id === wanted) : locations.find((l) => l.status === "ACTIVE");
  if (!location?.id) {
    throw new Error(wanted ? `Location ${wanted} not found in the sandbox account.` : "No active location in the sandbox account.");
  }
  return { id: location.id, currency: location.currency ?? "USD" };
}

import { sql } from "drizzle-orm";
import { getDb } from "./db";

export type ReadinessResult = {
  ready: boolean;
  database: "connected" | "not_configured" | "unavailable";
};

export async function checkReadiness(): Promise<ReadinessResult> {
  if (!process.env.DATABASE_URL) {
    return { ready: true, database: "not_configured" };
  }

  try {
    const db = await getDb();
    if (!db) return { ready: false, database: "unavailable" };
    await db.execute(sql`SELECT 1`);
    return { ready: true, database: "connected" };
  } catch {
    return { ready: false, database: "unavailable" };
  }
}

import { sql } from "drizzle-orm";
import { getDb } from "./db";

export type ReadinessResult = {
  ready: boolean;
  database: "connected" | "not_configured" | "unavailable";
};

export async function checkReadiness(): Promise<ReadinessResult> {
  if (!process.env.DATABASE_URL) {
    // Local and test servers can run without MySQL so that lightweight routes and
    // frontend work remain usable. Production must never advertise readiness when
    // its required database dependency is missing.
    return {
      ready: process.env.NODE_ENV !== "production",
      database: "not_configured",
    };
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

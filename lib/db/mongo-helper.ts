// lib/db/mongo-helper.ts — Compatibility shim for legacy imports.
// Backed 100% by MySQL via ./mysql. New code should import from "@/lib/db".
import "server-only";
import { getDb as getMySQLDb, type MySQLDatabase } from "./mysql";

export type Db = MySQLDatabase;

export async function getDb(): Promise<MySQLDatabase | null> {
  try {
    return await getMySQLDb();
  } catch (error) {
    console.error("[DB] Failed to get database connection:", error);
    return null;
  }
}

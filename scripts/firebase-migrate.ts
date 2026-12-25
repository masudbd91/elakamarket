import "./load-env.js";

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";
import { getFirebaseAdmin } from "../server/firebase-admin";
import { storageGetSignedUrl } from "../server/storage";

const TABLES = [
  "users",
  "seed_meta",
  "neighborhoods",
  "elaka_users",
  "user_blocks",
  "user_reports",
  "moderation_audit_logs",
  "chat_requests",
  "phone_otps",
  "elaka_sessions",
  "listings",
  "listing_favorites",
  "community_posts",
  "community_likes",
  "community_comments",
  "local_places",
  "chat_threads",
  "chat_messages",
] as const;

type Row = Record<string, unknown>;

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const copyMedia = args.has("--media");
const backupDir = path.resolve(process.env.FIREBASE_MIGRATION_BACKUP_DIR || "migration-backups");

function jsonSafe(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString("base64");
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  }
  return value;
}

function docId(row: Row): string {
  const value = row.id ?? row.key ?? row.slug;
  if (value === undefined || value === null) throw new Error("Every migrated row needs id, key, or slug");
  return String(value);
}

function firebaseUid(row: Row): string {
  const publicUserId = String(row.publicUserId || "").trim();
  if (!publicUserId) throw new Error(`elaka_users row ${String(row.id)} has no publicUserId`);
  return `elaka_${publicUserId}`;
}

async function loadRows(connection: mysql.Connection) {
  const result: Record<string, Row[]> = {};
  for (const table of TABLES) {
    const [rows] = await connection.query(`SELECT * FROM \`${table}\``);
    result[table] = rows as Row[];
  }
  return result;
}

async function writeBackup(rows: Record<string, Row[]>) {
  await fs.mkdir(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(backupDir, `mysql-${stamp}.json`);
  await fs.writeFile(file, JSON.stringify(jsonSafe(rows), null, 2) + "\n", { mode: 0o600 });
  return file;
}

async function importAuth(rows: Row[]) {
  const { auth } = getFirebaseAdmin();
  let created = 0;
  let updated = 0;
  const skipped: string[] = [];

  for (const row of rows) {
    const uid = firebaseUid(row);
    const phone = String(row.phone || "").trim();
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
      skipped.push(`${uid}: invalid E.164 phone ${phone || "<empty>"}`);
      continue;
    }
    const displayName = String(row.displayName || "Elaka user").slice(0, 80);
    try {
      await auth.getUser(uid);
      await auth.updateUser(uid, { phoneNumber: phone, displayName, disabled: false });
      updated += 1;
    } catch (error: any) {
      if (error?.code !== "auth/user-not-found") throw error;
      await auth.createUser({ uid, phoneNumber: phone, displayName, disabled: false });
      created += 1;
    }
  }

  return { created, updated, skipped };
}

async function importFirestore(rowsByTable: Record<string, Row[]>) {
  const { firestore } = getFirebaseAdmin();
  const usersByLegacyId = new Map(
    rowsByTable.elaka_users.map((row) => [String(row.id), firebaseUid(row)]),
  );
  let written = 0;
  const summaries: Record<string, number> = {};
  let batch = firestore.batch();
  let pending = 0;

  async function flush() {
    if (!pending) return;
    await batch.commit();
    batch = firestore.batch();
    pending = 0;
  }

  for (const table of TABLES) {
    for (const row of rowsByTable[table]) {
      const data: Row = { ...row, legacyTable: table, legacyId: docId(row) };
      if (table === "elaka_users") data.authUid = firebaseUid(row);
      if (table === "listings") {
        data.sellerAuthUid = usersByLegacyId.get(String(row.sellerId)) || null;
      }
      if (table === "chat_requests") {
        data.requesterAuthUid = usersByLegacyId.get(String(row.requesterId)) || null;
        data.recipientAuthUid = usersByLegacyId.get(String(row.recipientId)) || null;
      }
      if (table === "chat_threads") {
        const buyerAuthUid = usersByLegacyId.get(String(row.buyerId)) || null;
        const sellerAuthUid = usersByLegacyId.get(String(row.sellerId)) || null;
        data.buyerAuthUid = buyerAuthUid;
        data.sellerAuthUid = sellerAuthUid;
        data.memberAuthUids = [buyerAuthUid, sellerAuthUid].filter(Boolean);
      }
      const ref = firestore.collection(table).doc(docId(row));
      batch.set(ref, data, { merge: true });
      pending += 1;
      written += 1;
      summaries[table] = (summaries[table] || 0) + 1;
      if (pending >= 450) await flush();
    }
  }
  await flush();
  return { written, summaries };
}

function authUidForMedia(row: Row, usersByLegacyId: Map<string, string>): string {
  const legacyId = String(row.sellerId || row.authorId || row.senderId || row.userId || row.addedByUserId || "");
  return usersByLegacyId.get(legacyId) || "unmapped";
}

function mediaObjectPath(
  table: string,
  row: Row,
  authUid: string,
  hash: string,
): string {
  const suffix = `${docId(row)}-${hash}`;
  if (table === "chat_messages" && row.threadId != null) {
    return `media/chat/${String(row.threadId)}/${authUid}/${suffix}`;
  }
  if (table === "listings") {
    return `media/listings/${authUid}/${docId(row)}/image-${hash}`;
  }
  if (table === "community_posts") {
    return `media/community/${authUid}/${docId(row)}/image-${hash}`;
  }
  return `media/users/${authUid}/${table}-${suffix}`;
}

async function copyMediaForRows(rowsByTable: Record<string, Row[]>) {
  const { storage, firestore } = getFirebaseAdmin();
  const bucket = storage.bucket();
  let copied = 0;
  let skipped = 0;
  const usersByLegacyId = new Map(
    rowsByTable.elaka_users.map((row) => [String(row.id), firebaseUid(row)]),
  );

  for (const [table, rows] of Object.entries(rowsByTable)) {
    for (const row of rows) {
      for (const field of ["imageUrl"]) {
        const value = row[field];
        if (typeof value !== "string" || !value) continue;
        let sourceUrl = value;
        try {
          if (value.startsWith("/media/")) {
            const key = value.slice("/media/".length);
            sourceUrl = await storageGetSignedUrl(key);
          }
          if (!/^https?:\/\//i.test(sourceUrl)) {
            skipped += 1;
            continue;
          }
          const response = await fetch(sourceUrl);
          if (!response.ok) throw new Error(`source returned ${response.status}`);
          const buffer = Buffer.from(await response.arrayBuffer());
          const contentType = response.headers.get("content-type") || "application/octet-stream";
          const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16);
          const objectPath = mediaObjectPath(
            table,
            row,
            authUidForMedia(row, usersByLegacyId),
            hash,
          );
          await bucket.file(objectPath).save(buffer, {
            resumable: false,
            metadata: { contentType, cacheControl: "public,max-age=31536000,immutable" },
          });
          await firestore.collection(table).doc(docId(row)).set({
            [`${field}FirebaseStoragePath`]: objectPath,
          }, { merge: true });
          copied += 1;
        } catch (error) {
          skipped += 1;
          console.warn(`[Firebase migration] media skipped ${table}/${docId(row)}:`, error instanceof Error ? error.message : error);
        }
      }
    }
  }
  return { copied, skipped };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  if (!dryRun && !process.env.FIREBASE_PROJECT_ID) throw new Error("FIREBASE_PROJECT_ID is required");
  if (dryRun) {
    console.log("Dry run: no Firebase writes will be performed.");
  }

  const connection = await mysql.createConnection(process.env.DATABASE_URL);
  try {
    const rows = await loadRows(connection);
    const backupFile = await writeBackup(rows);
    console.log(`Local backup written with mode 0600: ${backupFile}`);
    console.log(`Rows loaded: ${Object.values(rows).reduce((sum, table) => sum + table.length, 0)}`);

    if (dryRun) return;
    const auth = await importAuth(rows.elaka_users);
    console.log(`Firebase Auth: ${auth.created} created, ${auth.updated} updated, ${auth.skipped.length} skipped`);
    if (auth.skipped.length) console.warn(auth.skipped.join("\n"));

    const firestore = await importFirestore(rows);
    console.log(`Firestore: ${firestore.written} documents written`);
    console.log(JSON.stringify(firestore.summaries, null, 2));

    if (copyMedia) {
      const media = await copyMediaForRows(rows);
      console.log(`Firebase Storage: ${media.copied} copied, ${media.skipped} skipped`);
    } else {
      console.log("Firebase Storage: skipped; rerun with --media after verifying S3 credentials and bucket access.");
    }
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error("Firebase migration failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

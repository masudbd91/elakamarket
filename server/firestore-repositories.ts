import { TRPCError } from "@trpc/server";
import {
  FieldValue,
  Timestamp,
  type DocumentData,
  type Firestore,
} from "firebase-admin/firestore";
import { BANGLADESH_NEIGHBORHOODS } from "./neighborhood-data";
import { getFirebaseAdmin } from "./firebase-admin";

export type FirestoreElakaUser = {
  id: number;
  authUid: string;
  phone: string;
  maskedPhone: string;
  deviceId: string;
  publicUserId: string;
  displayName: string;
  avatarColor: string;
  trustScoreTenths: number;
  primaryNeighborhoodId: number;
  secondaryNeighborhoodId: number | null;
  activeScope: "primary" | "secondary" | "both";
  firstBadgeUnlocked: boolean;
  isSeedAccount?: boolean;
  verifiedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type FirestoreNeighborhood = {
  id: number;
  slug: string;
  nameEn: string;
  nameBn: string;
  city: string;
  zone: string;
  lat: number;
  lng: number;
  landmark: string;
};

const neighborhoodSeedPromises = new WeakMap<Firestore, Promise<void>>();

export function requireFirestore(): Firestore {
  try {
    return getFirebaseAdmin().firestore;
  } catch {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Firebase Firestore is not configured on the server.",
    });
  }
}

export async function ensureFirestoreNeighborhoods(
  firestore = requireFirestore(),
): Promise<void> {
  const pending = neighborhoodSeedPromises.get(firestore);
  if (pending) return pending;
  const seedPromise = seedNeighborhoods(firestore).catch((error) => {
    neighborhoodSeedPromises.delete(firestore);
    throw error;
  });
  neighborhoodSeedPromises.set(firestore, seedPromise);
  return seedPromise;
}

async function seedNeighborhoods(firestore: Firestore): Promise<void> {
  const collection = firestore.collection("neighborhoods");
  const snapshots = await Promise.all(
    BANGLADESH_NEIGHBORHOODS.map((_, index) =>
      collection.doc(String(index + 1)).get(),
    ),
  );
  if (snapshots.every((snapshot) => snapshot.exists)) return;
  const batch = firestore.batch();
  for (const [index, neighborhood] of BANGLADESH_NEIGHBORHOODS.entries()) {
    if (snapshots[index]?.exists) continue;
    const id = index + 1;
    batch.set(
      collection.doc(String(id)),
      { ...neighborhood, id },
    );
  }
  await batch.commit();
}

export async function allocateNumericId(
  firestore: Firestore,
  collectionName: string,
): Promise<number> {
  const counter = firestore.collection("seed_meta").doc(`counter_${collectionName}`);
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(counter);
    const currentValue = snapshot.exists ? Number(snapshot.get("value")) : 0;
    if (!Number.isSafeInteger(currentValue) || currentValue < 0) {
      throw new Error(`Invalid Firestore ID counter for ${collectionName}.`);
    }
    const nextValue = currentValue + 1;
    transaction.set(counter, { value: nextValue });
    return nextValue;
  });
}

export async function getByNumericId<T extends DocumentData>(
  firestore: Firestore,
  collectionName: string,
  id: number,
): Promise<T | null> {
  const snapshot = await firestore.collection(collectionName).doc(String(id)).get();
  if (!snapshot.exists) return null;
  return snapshot.data() as T;
}

export async function queryByField<T extends DocumentData>(
  firestore: Firestore,
  collectionName: string,
  field: string,
  value: unknown,
): Promise<T[]> {
  const snapshot = await firestore
    .collection(collectionName)
    .where(field, "==", value)
    .get();
  return snapshot.docs.map((document) => document.data() as T);
}

export async function queryByIds<T extends DocumentData>(
  firestore: Firestore,
  collectionName: string,
  ids: number[],
): Promise<T[]> {
  const uniqueIds = [...new Set(ids)];
  const results: T[] = [];
  for (let index = 0; index < uniqueIds.length; index += 30) {
    const group = uniqueIds.slice(index, index + 30);
    if (!group.length) continue;
    const snapshot = await firestore
      .collection(collectionName)
      .where("id", "in", group)
      .get();
    results.push(...snapshot.docs.map((document) => document.data() as T));
  }
  return results;
}

export function dateValue(value: unknown): Date {
  if (value instanceof Date) return value;
  if (value instanceof Timestamp) return value.toDate();
  if (
    typeof value === "object" &&
    value !== null &&
    "toDate" in value &&
    typeof value.toDate === "function"
  ) {
    return value.toDate();
  }
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  throw new Error("Firestore document has an invalid date field.");
}

export function toFirestoreDate(value: unknown): Date {
  return value instanceof Date ? value : dateValue(value);
}

export function firestoreServerTimestamp() {
  return FieldValue.serverTimestamp();
}

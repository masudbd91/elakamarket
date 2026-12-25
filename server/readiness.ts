import { getFirebaseAdmin } from "./firebase-admin";

export type ReadinessResult = {
  ready: boolean;
  firebase: "connected" | "not_configured" | "unavailable";
};

export async function checkReadiness(): Promise<ReadinessResult> {
  if (!process.env.FIREBASE_PROJECT_ID || !process.env.FIREBASE_STORAGE_BUCKET) {
    return { ready: false, firebase: "not_configured" };
  }

  try {
    const firebase = getFirebaseAdmin();
    await firebase.firestore.listCollections();
    await firebase.storage.bucket().getMetadata();
    return { ready: true, firebase: "connected" };
  } catch {
    return { ready: false, firebase: "unavailable" };
  }
}

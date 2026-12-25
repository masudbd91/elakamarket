import { getApps, initializeApp, cert, applicationDefault, type App } from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { getStorage, type Storage } from "firebase-admin/storage";

let cached: { app: App; auth: Auth; firestore: Firestore; storage: Storage } | null = null;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}; Firebase Admin is not configured.`);
  return value;
}

export function getFirebaseAdmin() {
  if (cached) return cached;

  const app = getApps()[0] ?? initializeApp(
    process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY
      ? {
          credential: cert({
            projectId: required("FIREBASE_PROJECT_ID"),
            clientEmail: required("FIREBASE_CLIENT_EMAIL"),
            privateKey: required("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n"),
          }),
          storageBucket: process.env.FIREBASE_STORAGE_BUCKET || undefined,
        }
      : {
          credential: applicationDefault(),
          projectId: required("FIREBASE_PROJECT_ID"),
          storageBucket: process.env.FIREBASE_STORAGE_BUCKET || undefined,
        },
  );

  cached = {
    app,
    auth: getAuth(app),
    firestore: getFirestore(app),
    storage: getStorage(app),
  };
  return cached;
}

import { getApp } from "@react-native-firebase/app";
import { getAuth } from "@react-native-firebase/auth";
import { getFirestore } from "@react-native-firebase/firestore";
import { getStorage } from "@react-native-firebase/storage";
import { getFirebaseClientConfig } from "./firebase-config";

function getConfiguredFirebaseApp() {
  const app = getApp();
  const clientConfig = getFirebaseClientConfig();
  if (app.options.projectId !== clientConfig.projectId) {
    throw new Error("Firebase Android project configuration does not match.");
  }
  return app;
}

export function getFirebaseApp() {
  return getConfiguredFirebaseApp();
}

export function getFirebaseAuth() {
  return getAuth(getConfiguredFirebaseApp());
}

export function getFirebaseFirestore() {
  return getFirestore(getConfiguredFirebaseApp());
}

export function getFirebaseStorage() {
  return getStorage(getConfiguredFirebaseApp());
}

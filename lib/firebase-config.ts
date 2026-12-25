export type FirebaseClientConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
};

type FirebaseClientEnvironment = Record<string, string | undefined>;

const REQUIRED_CONFIG = [
  ["EXPO_PUBLIC_FIREBASE_API_KEY", "apiKey"],
  ["EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN", "authDomain"],
  ["EXPO_PUBLIC_FIREBASE_PROJECT_ID", "projectId"],
  ["EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET", "storageBucket"],
  ["EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID", "messagingSenderId"],
  ["EXPO_PUBLIC_FIREBASE_APP_ID", "appId"],
] as const;

export function getFirebaseClientConfig(
  env: FirebaseClientEnvironment = process.env,
): FirebaseClientConfig {
  const values = new Map(
    REQUIRED_CONFIG.map(([key]) => [key, env[key]?.trim() ?? ""]),
  );
  const missing = REQUIRED_CONFIG.filter(([key]) => !values.get(key)).map(
    ([key]) => key,
  );

  if (missing.length > 0) {
    throw new Error(
      `Firebase client configuration is incomplete: ${missing.join(", ")}`,
    );
  }

  return {
    apiKey: values.get("EXPO_PUBLIC_FIREBASE_API_KEY")!,
    authDomain: values.get("EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN")!,
    projectId: values.get("EXPO_PUBLIC_FIREBASE_PROJECT_ID")!,
    storageBucket: values.get("EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET")!,
    messagingSenderId: values.get("EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID")!,
    appId: values.get("EXPO_PUBLIC_FIREBASE_APP_ID")!,
  };
}

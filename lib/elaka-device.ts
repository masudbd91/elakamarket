import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { getApiBaseUrl } from "@/constants/oauth";
import { generateSecureDeviceId as generateSecureDeviceIdForPlatform } from "@/lib/secure-random";

const DEVICE_ID_KEY = "elaka_device_id_v1";
const SESSION_TOKEN_KEY = "elaka_phone_session_v1";

let cachedDeviceId: string | null = null;
let cachedSessionToken: string | null = null;

export function generateSecureDeviceId(): string {
  return generateSecureDeviceIdForPlatform(Platform.OS);
}

async function readItem(key: string): Promise<string | null> {
  try {
    if (Platform.OS === "web") {
      if (key === SESSION_TOKEN_KEY) return null;
      return typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
    }
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function writeItem(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === "web") {
      if (key === SESSION_TOKEN_KEY) return;
      if (typeof window !== "undefined") {
        window.localStorage.setItem(key, value);
      }
      return;
    }
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Ignore storage write errors gracefully
  }
}

async function deleteItem(key: string): Promise<void> {
  try {
    if (Platform.OS === "web") {
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(key);
      }
      return;
    }
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Ignore storage delete errors gracefully
  }
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;
  const existing = await readItem(DEVICE_ID_KEY);
  if (existing && existing.length >= 8) {
    cachedDeviceId = existing;
    return existing;
  }
  const fresh = generateSecureDeviceId();
  cachedDeviceId = fresh;
  await writeItem(DEVICE_ID_KEY, fresh);
  return fresh;
}

export async function getElakaSessionToken(): Promise<string | null> {
  if (cachedSessionToken) return cachedSessionToken;
  const stored = await readItem(SESSION_TOKEN_KEY);
  cachedSessionToken = stored;
  return stored;
}

export async function saveElakaSessionToken(token: string): Promise<void> {
  if (Platform.OS === "web") return;
  cachedSessionToken = token;
  await writeItem(SESSION_TOKEN_KEY, token);
}

export async function clearElakaSessionToken(): Promise<void> {
  cachedSessionToken = null;
  await deleteItem(SESSION_TOKEN_KEY);
}

/**
 * Resolves managed `/manus-storage/...` paths across Web Preview (relative edge path)
 * and native Expo Go / Android builds (prefixed with current API origin).
 */
export function resolveAssetUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("data:")) {
    return url;
  }
  if (Platform.OS === "web") {
    return url;
  }
  const base = getApiBaseUrl();
  if (!base) return url;
  return `${base.replace(/\/+$/, "")}/${url.replace(/^\/+/, "")}`;
}

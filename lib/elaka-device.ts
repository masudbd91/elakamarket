import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { getApiBaseUrl } from "@/constants/oauth";

const DEVICE_ID_KEY = "elaka_device_id_v1";
const SESSION_TOKEN_KEY = "elaka_phone_session_v1";

let cachedDeviceId: string | null = null;
let cachedSessionToken: string | null = null;

function generateRandomId(): string {
  const bytes = new Array<string>(16);
  for (let i = 0; i < 16; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, "0");
  }
  return `elaka_${Platform.OS}_${bytes.join("")}`;
}

async function readItem(key: string): Promise<string | null> {
  try {
    if (Platform.OS === "web") {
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
  const fresh = generateRandomId();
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

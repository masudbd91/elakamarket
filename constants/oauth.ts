import * as ReactNative from "react-native";
import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;
const configuredApiBaseUrl =
  extra.apiBaseUrl ?? process.env.EXPO_PUBLIC_API_BASE_URL ?? "";
export const API_BASE_URL =
  configuredApiBaseUrl === "same-origin" ? "" : configuredApiBaseUrl;

export function getApiBaseUrl(): string {
  if (API_BASE_URL) return API_BASE_URL.replace(/\/$/, "");
  if (ReactNative.Platform.OS === "web" && typeof window !== "undefined") {
    return window.location.origin;
  }
  if (ReactNative.Platform.OS === "web") {
    return process.env.NODE_ENV === "production" ? "" : "http://localhost:3000";
  }
  throw new Error("EXPO_PUBLIC_API_BASE_URL is required outside web development.");
}

export const SESSION_TOKEN_KEY = "elaka_session_token";
export const USER_INFO_KEY = "elaka_user_info";

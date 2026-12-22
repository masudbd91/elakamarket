import { Platform } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

export type NeighborhoodScope = "primary" | "secondary" | "both";

export function parseScope(value: unknown): NeighborhoodScope | undefined {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate === "primary" || candidate === "secondary" || candidate === "both"
    ? candidate
    : undefined;
}

export function useElakaWebQuery() {
  const router = useRouter();
  const params = useLocalSearchParams<Record<string, string | string[]>>();

  const setQueryParams = (next: Record<string, string | undefined>) => {
    if (Platform.OS !== "web") return;
    const merged: Record<string, string> = {};
    Object.entries(params).forEach(([key, value]) => {
      const first = Array.isArray(value) ? value[0] : value;
      if (first) merged[key] = first;
    });
    Object.entries(next).forEach(([key, value]) => {
      if (value) merged[key] = value;
      else delete merged[key];
    });
    router.setParams(merged as never);
  };

  return { params, setQueryParams };
}

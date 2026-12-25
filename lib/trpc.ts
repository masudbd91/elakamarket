import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import type { AppRouter } from "@/server/routers";
import { getApiBaseUrl } from "@/constants/oauth";
import * as Auth from "@/lib/_core/auth";
import { getOrCreateDeviceId } from "@/lib/elaka-device";
import { getCurrentFirebaseIdToken } from "@/lib/firebase-phone-auth";

export const trpc = createTRPCReact<AppRouter>();

export function createTRPCClient() {
  return trpc.createClient({
    links: [
      httpBatchLink({
        url: `${getApiBaseUrl()}/api/trpc`,
        transformer: superjson,
        async headers() {
          const token = await Auth.getSessionToken();
          const deviceId = await getOrCreateDeviceId();
          const firebaseIdToken = await getCurrentFirebaseIdToken();
          const headers: Record<string, string> = {};
          if (token) headers.Authorization = `Bearer ${token}`;
          headers["x-elaka-device-id"] = deviceId;
          if (firebaseIdToken) headers["x-firebase-id-token"] = firebaseIdToken;
          return headers;
        },
        fetch(url, options) {
          return fetch(url, {
            ...options,
            credentials: "include",
          });
        },
      }),
    ],
  });
}

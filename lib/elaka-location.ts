import { Platform } from "react-native";
import * as Location from "expo-location";

export type LocationPermissionState = "undetermined" | "granted" | "denied";

export type LiveCoordinates = {
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  updatedAt: number;
};

export type RequestLocationResult =
  | {
      ok: true;
      permission: "granted";
      coords: LiveCoordinates;
    }
  | {
      ok: false;
      permission: LocationPermissionState;
      error: string;
    };

/**
 * Checks current foreground location permission without prompting the user.
 */
export async function checkLocationPermission(): Promise<LocationPermissionState> {
  if (Platform.OS === "web") {
    try {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        return "denied";
      }
      if ("permissions" in navigator && navigator.permissions?.query) {
        const res = await navigator.permissions.query({
          name: "geolocation" as PermissionName,
        });
        if (res.state === "granted") return "granted";
        if (res.state === "denied") return "denied";
      }
      return "undetermined";
    } catch {
      return "undetermined";
    }
  }

  try {
    const res = await Location.getForegroundPermissionsAsync();
    if (res.granted) return "granted";
    if (res.status === Location.PermissionStatus.DENIED) return "denied";
    return "undetermined";
  } catch {
    return "undetermined";
  }
}

/**
 * Explicitly requests foreground location permission and reads the user's current GPS coordinates.
 * Works on iOS, Android (Expo Go + standalone APK/AAB), and Web browsers.
 */
export async function requestAndFetchLiveLocation(): Promise<RequestLocationResult> {
  if (Platform.OS === "web") {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return {
        ok: false,
        permission: "denied",
        error: "Browser geolocation is not available on this device.",
      };
    }

    return new Promise<RequestLocationResult>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          resolve({
            ok: true,
            permission: "granted",
            coords: {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracyMeters: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
              updatedAt: Date.now(),
            },
          });
        },
        (err) => {
          const denied = err.code === 1;
          resolve({
            ok: false,
            permission: denied ? "denied" : "undetermined",
            error: denied
              ? "Location permission was denied. Allow location access in your browser settings to see nearby spots on Google Maps."
              : "Could not lock onto your GPS right now. Please try again.",
          });
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 30000,
        },
      );
    });
  }

  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) {
      return {
        ok: false,
        permission: "denied",
        error:
          "Location permission was denied. Enable Location in phone Settings to see live nearby places on Google Maps.",
      };
    }

    // Fast path: check recent cached position first if < 45 seconds old
    try {
      const last = await Location.getLastKnownPositionAsync({
        maxAge: 45_000,
        requiredAccuracy: 500,
      });
      if (last?.coords) {
        return {
          ok: true,
          permission: "granted",
          coords: {
            lat: last.coords.latitude,
            lng: last.coords.longitude,
            accuracyMeters: last.coords.accuracy ?? null,
            updatedAt: Date.now(),
          },
        };
      }
    } catch {
      // Fall through to live position fetch
    }

    const current = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      ok: true,
      permission: "granted",
      coords: {
        lat: current.coords.latitude,
        lng: current.coords.longitude,
        accuracyMeters: current.coords.accuracy ?? null,
        updatedAt: Date.now(),
      },
    };
  } catch (err: any) {
    return {
      ok: false,
      permission: "undetermined",
      error: err?.message || "Could not read your device location right now.",
    };
  }
}

export function buildGoogleMapsDirectionsUrl(
  destLat: number,
  destLng: number,
  origin?: { lat: number; lng: number } | null,
): string {
  const params = new URLSearchParams({
    api: "1",
    destination: `${destLat.toFixed(6)},${destLng.toFixed(6)}`,
    travelmode: "walking",
  });
  if (origin) {
    params.set("origin", `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function buildGoogleMapsPlaceUrl(lat: number, lng: number, label?: string): string {
  const query = label ? `${label} @${lat.toFixed(6)},${lng.toFixed(6)}` : `${lat.toFixed(6)},${lng.toFixed(6)}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function buildGoogleMapsNearbySearchUrl(
  lat: number,
  lng: number,
  keyword = "shops and cafes",
): string {
  return `https://www.google.com/maps/search/${encodeURIComponent(keyword)}/@${lat.toFixed(6)},${lng.toFixed(6)},15z`;
}

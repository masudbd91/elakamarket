import { haversineDistanceKm } from "../shared/elaka";

export type DiscoveredLivePlace = {
  externalId: string;
  name: string;
  category: string;
  address: string;
  openHours: string;
  phoneHint: string | null;
  description: string;
  lat: number;
  lng: number;
  distanceKm: number;
  ratingTenths: number;
  reviewsCount: number;
  neighborhoodNameEn: string;
  neighborhoodNameBn: string;
  source: "live_map";
};

type CacheEntry<T> = {
  expiresAt: number;
  value: T;
};

const CACHE_TTL_MS = 5 * 60 * 1000;
const reverseCache = new Map<string, CacheEntry<string | null>>();
const nearbyCache = new Map<string, CacheEntry<DiscoveredLivePlace[]>>();

function getPlatformMapsProxyBase(): string | null {
  const raw = (process.env.MANUS_API_URL || process.env.BUILT_IN_FORGE_API_URL || "").trim();
  if (!raw) return null;
  return `${raw.replace(/\/$/, "")}/v1/maps/proxy`;
}

function getPlatformServerMapsKey(): string | null {
  const key = (process.env.MANUS_API_KEY || process.env.BUILT_IN_FORGE_API_KEY || "").trim();
  return key || null;
}

/**
 * Returns the browser-safe Google Maps JavaScript API script URL using MANUS_API_BROWSER_KEY
 * (never exposes server MANUS_API_KEY to clients).
 */
export function getBrowserGoogleMapsJsUrl(): string | null {
  const base = getPlatformMapsProxyBase();
  const browserKey = (process.env.MANUS_API_BROWSER_KEY || "").trim();
  if (base && browserKey) {
    return `${base}/maps/api/js?key=${encodeURIComponent(browserKey)}&libraries=places`;
  }
  const explicitPublicKey = (process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || "").trim();
  if (explicitPublicKey) {
    return `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(explicitPublicKey)}&libraries=places`;
  }
  return null;
}

function coordKey(lat: number, lng: number, precision = 3): string {
  return `${lat.toFixed(precision)},${lng.toFixed(precision)}`;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reverse-geocodes live GPS coordinates into a concise neighborhood/street label
 * using Google Geocoding API through the platform Maps proxy (with OSM fallback).
 */
export async function reverseGeocodeAreaLabel(lat: number, lng: number): Promise<string | null> {
  const key = coordKey(lat, lng, 3);
  const hit = reverseCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value;
  }

  const proxyBase = getPlatformMapsProxyBase();
  const serverKey = getPlatformServerMapsKey();

  if (proxyBase && serverKey) {
    try {
      const url = `${proxyBase}/maps/api/geocode/json?latlng=${lat.toFixed(6)},${lng.toFixed(6)}&key=${encodeURIComponent(serverKey)}`;
      const resp = await fetchWithTimeout(url, { headers: { Accept: "application/json" } }, 4000);
      if (resp.ok) {
        const json = (await resp.json()) as {
          status?: string;
          results?: Array<{
            formatted_address?: string;
            address_components?: Array<{ long_name: string; types: string[] }>;
          }>;
        };
        const first = json.results?.[0];
        if (json.status === "OK" && first) {
          const allComps = (json.results ?? [])
            .slice(0, 5)
            .flatMap((r) => r.address_components ?? []);
          const findType = (t: string) =>
            allComps.find((c) => c.types.includes(t))?.long_name?.trim() || "";
          const subArea =
            findType("neighborhood") ||
            findType("sublocality_level_1") ||
            findType("sublocality_level_2") ||
            findType("sublocality") ||
            findType("route");
          const city =
            findType("locality") ||
            findType("administrative_area_level_2") ||
            findType("administrative_area_level_1");
          const parts = [subArea, city].filter(Boolean);
          const deduped = Array.from(new Set(parts));
          const label =
            deduped.slice(0, 2).join(", ") ||
            first.formatted_address?.split(",").slice(0, 2).join(", ").trim() ||
            null;
          reverseCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value: label });
          return label;
        }
      }
    } catch {
      // Fall through to Nominatim fallback
    }
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&zoom=16&addressdetails=1`;
    const resp = await fetchWithTimeout(
      url,
      {
        headers: {
          Accept: "application/json",
          "User-Agent": "ElakaBangladeshApp/1.0 (+https://www.elakamarket.com)",
        },
      },
      3000,
    );
    if (!resp.ok) {
      reverseCache.set(key, { expiresAt: Date.now() + 60_000, value: null });
      return null;
    }
    const json = (await resp.json()) as {
      address?: Record<string, string>;
      name?: string;
    };
    const addr = json.address ?? {};
    const area =
      addr.neighbourhood ||
      addr.suburb ||
      addr.quarter ||
      addr.road ||
      addr.village ||
      addr.town ||
      addr.city_district ||
      json.name;
    const city = addr.city || addr.town || addr.state_district || addr.state || "";
    const label = [area, city].filter((p) => Boolean(p && p.trim())).slice(0, 2).join(", ") || null;
    reverseCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value: label });
    return label;
  } catch {
    reverseCache.set(key, { expiresAt: Date.now() + 45_000, value: null });
    return null;
  }
}

function mapGoogleTypesToElakaCategory(types: string[]): {
  category: string;
  label: string;
} {
  const t = new Set(types.map((x) => x.toLowerCase()));
  if (
    t.has("cafe") ||
    t.has("restaurant") ||
    t.has("bakery") ||
    t.has("meal_takeaway") ||
    t.has("food")
  ) {
    return { category: "tea_snacks", label: "Cafe & Food" };
  }
  if (
    t.has("pharmacy") ||
    t.has("drugstore") ||
    t.has("hospital") ||
    t.has("doctor") ||
    t.has("dentist") ||
    t.has("health")
  ) {
    return { category: "pharmacy", label: "Pharmacy & Health" };
  }
  if (
    t.has("supermarket") ||
    t.has("grocery_or_supermarket") ||
    t.has("convenience_store") ||
    t.has("shopping_mall") ||
    t.has("department_store")
  ) {
    return { category: "grocery", label: "Grocery & Bazar" };
  }
  if (t.has("laundry") || t.has("clothing_store")) {
    return { category: "tailor_laundry", label: "Tailor & Laundry" };
  }
  if (
    t.has("electronics_store") ||
    t.has("hardware_store") ||
    t.has("car_repair") ||
    t.has("bicycle_store")
  ) {
    return { category: "repair_tech", label: "Repair & Tech" };
  }
  if (
    t.has("school") ||
    t.has("university") ||
    t.has("library") ||
    t.has("book_store")
  ) {
    return { category: "tuition", label: "Study & Books" };
  }
  return { category: "grocery", label: "Nearby Place" };
}

function isGenericPoliticalArea(types: string[]): boolean {
  const t = new Set(types.map((x) => x.toLowerCase()));
  if (t.has("locality") || t.has("administrative_area_level_1") || t.has("administrative_area_level_2") || t.has("country")) {
    return true;
  }
  if (t.has("political") && !t.has("establishment") && !t.has("point_of_interest")) {
    return true;
  }
  return false;
}

/**
 * Fetches real nearby places around the user's live GPS coordinates via Google Places Nearby Search
 * (through the platform Google Maps proxy), returning real ratings, addresses, open status, and distances.
 */
export async function fetchLiveNearbyPlaces(
  lat: number,
  lng: number,
  areaLabel: string | null,
  radiusMeters = 2200,
): Promise<DiscoveredLivePlace[]> {
  const key = `${coordKey(lat, lng, 3)}:${radiusMeters}`;
  const hit = nearbyCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value;
  }

  const clampedRadius = Math.max(500, Math.min(4500, Math.round(radiusMeters)));
  const proxyBase = getPlatformMapsProxyBase();
  const serverKey = getPlatformServerMapsKey();

  if (proxyBase && serverKey) {
    try {
      const url = `${proxyBase}/maps/api/place/nearbysearch/json?location=${lat.toFixed(6)},${lng.toFixed(6)}&radius=${clampedRadius}&key=${encodeURIComponent(serverKey)}`;
      const resp = await fetchWithTimeout(url, { headers: { Accept: "application/json" } }, 4500);
      if (resp.ok) {
        const data = (await resp.json()) as {
          status?: string;
          results?: Array<{
            place_id?: string;
            name?: string;
            vicinity?: string;
            rating?: number;
            user_ratings_total?: number;
            types?: string[];
            business_status?: string;
            opening_hours?: { open_now?: boolean };
            geometry?: { location?: { lat?: number; lng?: number } };
          }>;
        };

        if (data.status === "OK" && Array.isArray(data.results)) {
          const seen = new Set<string>();
          const places: DiscoveredLivePlace[] = [];

          for (const item of data.results) {
            const pLat = item.geometry?.location?.lat;
            const pLng = item.geometry?.location?.lng;
            const cleanName = item.name?.trim();
            const types = item.types ?? [];
            if (
              !cleanName ||
              typeof pLat !== "number" ||
              typeof pLng !== "number" ||
              isGenericPoliticalArea(types) ||
              item.business_status === "CLOSED_PERMANENTLY"
            ) {
              continue;
            }

            const dedupeKey = cleanName.toLowerCase();
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);

            const mapped = mapGoogleTypesToElakaCategory(types);
            const distanceKm = haversineDistanceKm(lat, lng, pLat, pLng);
            const openStatus =
              item.opening_hours?.open_now === true
                ? "Open now · Google Maps"
                : item.opening_hours?.open_now === false
                  ? "Closed right now · Google Maps"
                  : "Live hours on Google Maps";

            const ratingTenths =
              typeof item.rating === "number" && item.rating > 0
                ? Math.round(item.rating * 10)
                : 45;
            const reviewsCount =
              typeof item.user_ratings_total === "number" ? item.user_ratings_total : 0;

            places.push({
              externalId: `gplace_${item.place_id || dedupeKey}`,
              name: cleanName,
              category: mapped.category,
              address: item.vicinity?.trim() || areaLabel || "Near your live GPS",
              openHours: openStatus,
              phoneHint: null,
              description: `${mapped.label} from Google Maps near your live location. Tap Directions to navigate.`,
              lat: pLat,
              lng: pLng,
              distanceKm,
              ratingTenths,
              reviewsCount,
              neighborhoodNameEn: areaLabel || "Near You",
              neighborhoodNameBn: "আপনার আশেপাশে",
              source: "live_map",
            });
          }

          places.sort((a, b) => a.distanceKm - b.distanceKm);
          const trimmed = places.slice(0, 18);
          nearbyCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value: trimmed });
          return trimmed;
        }
      }
    } catch {
      // Fall back to empty array gracefully if Google proxy times out
    }
  }

  nearbyCache.set(key, { expiresAt: Date.now() + 45_000, value: [] });
  return [];
}

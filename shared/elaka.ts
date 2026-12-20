export const ELAKA_COLORS = {
  skyBlue: "#2C99D6",
  skyBlueDark: "#1E7CB3",
  skyBlueSoft: "#EAF5FC",
  cloudWhite: "#F8FAFC",
  cardWhite: "#FFFFFF",
  scarletRed: "#EB2F33",
  scarletRedDark: "#C81E22",
  scarletRedSoft: "#FEECEC",
  ink: "#0F172A",
  inkSecondary: "#334155",
  muted: "#64748B",
  border: "#E2E8F0",
  success: "#16A34A",
  successSoft: "#DCFCE7",
  warning: "#D97706",
  warningSoft: "#FEF3C7",
} as const;

export const MAX_SECONDARY_NEIGHBORHOOD_KM = 8;

export type NormalizedPhoneResult =
  | {
      ok: true;
      e164: string;
      local: string;
      masked: string;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Validates and normalizes Bangladeshi mobile numbers (013-019, 11 local digits).
 */
export function normalizeBangladeshPhone(raw: string): NormalizedPhoneResult {
  const digits = raw.replace(/[^\d]/g, "");
  let local11 = "";

  if (digits.length === 13 && digits.startsWith("8801")) {
    local11 = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("01")) {
    local11 = digits;
  } else if (digits.length === 10 && digits.startsWith("1")) {
    local11 = `0${digits}`;
  } else {
    return {
      ok: false,
      error: "Enter a valid 11-digit Bangladesh mobile number (e.g. 01712-345678).",
    };
  }

  if (!/^01[3-9]\d{8}$/.test(local11)) {
    return {
      ok: false,
      error: "Bangladesh mobile numbers must start with 013, 014, 015, 016, 017, 018, or 019.",
    };
  }

  const e164 = `+88${local11}`;
  const local = `${local11.slice(0, 5)}-${local11.slice(5)}`;
  const masked = `+880 ${local11.slice(1, 3)}XX-XXX${local11.slice(8)}`;
  return { ok: true, e164, local, masked };
}

export function maskBangladeshPhone(e164: string): string {
  const res = normalizeBangladeshPhone(e164);
  return res.ok ? res.masked : e164;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function formatDistance(km: number): string {
  if (!Number.isFinite(km) || km < 0) return "Nearby";
  if (km < 0.15) return "150m";
  if (km < 1) {
    const meters = Math.max(100, Math.round((km * 1000) / 50) * 50);
    return `${meters}m`;
  }
  return `${km.toFixed(1)} km`;
}

export function isEligibleSecondaryNeighborhood(
  primary: { id: number; lat: number; lng: number },
  candidate: { id: number; lat: number; lng: number },
): { eligible: boolean; distanceKm: number } {
  if (primary.id === candidate.id) {
    return { eligible: false, distanceKm: 0 };
  }
  const distanceKm = haversineDistanceKm(primary.lat, primary.lng, candidate.lat, candidate.lng);
  return {
    eligible: distanceKm <= MAX_SECONDARY_NEIGHBORHOOD_KM,
    distanceKm,
  };
}

export function formatBdt(price: number, isFree?: boolean): string {
  if (isFree || price <= 0) {
    return "ফ্রি · Free";
  }
  try {
    return `৳${Math.round(price).toLocaleString("en-IN")}`;
  } catch {
    return `৳${Math.round(price)}`;
  }
}

export function formatRelativeTime(input: Date | string): string {
  const date = input instanceof Date ? input : new Date(input);
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function formatTrustScore(tenths: number): string {
  const clamped = Math.max(100, Math.min(999, Math.round(tenths)));
  return `${(clamped / 10).toFixed(1)}°`;
}

export function getTrustTier(tenths: number): {
  label: string;
  bnLabel: string;
  progress: number;
  color: string;
} {
  const score = tenths / 10;
  const progress = Math.max(0.15, Math.min(1, (score - 20) / 40));
  if (score >= 42) {
    return {
      label: "Trusted Neighbor",
      bnLabel: "সেরা প্রতিবেশী",
      progress,
      color: ELAKA_COLORS.scarletRed,
    };
  }
  if (score >= 38) {
    return {
      label: "Active Neighbor",
      bnLabel: "সক্রিয় প্রতিবেশী",
      progress,
      color: ELAKA_COLORS.skyBlue,
    };
  }
  return {
    label: "Verified Member",
    bnLabel: "ভেরিফায়েড সদস্য",
    progress,
    color: ELAKA_COLORS.skyBlue,
  };
}

export const LISTING_CATEGORIES = [
  { id: "all", label: "All", bn: "সব" },
  { id: "electronics", label: "Electronics", bn: "ইলেকট্রনিক্স" },
  { id: "furniture", label: "Furniture", bn: "আসবাবপত্র" },
  { id: "vehicles", label: "Cycles & Bikes", bn: "সাইকেল/বাইক" },
  { id: "fashion", label: "Fashion", bn: "পোশাক" },
  { id: "home", label: "Home & IPS", bn: "হোম/আইপিএস" },
  { id: "books", label: "Books & Study", bn: "বই ও পড়াশোনা" },
  { id: "free", label: "Free Giveaway", bn: "ফ্রি শেয়ার" },
] as const;

export type ListingCategoryId = (typeof LISTING_CATEGORIES)[number]["id"];

export const LISTING_CONDITIONS = [
  { id: "like_new", label: "Like New", bn: "প্রায় নতুন" },
  { id: "good", label: "Good Condition", bn: "ভালো অবস্থা" },
  { id: "fair", label: "Used / Fair", bn: "ব্যবহৃত" },
] as const;

export const COMMUNITY_TOPICS = [
  { id: "all", label: "All", bn: "সব" },
  { id: "news", label: "Local News", bn: "এলাকার খবর" },
  { id: "recommendations", label: "Ask & Recommend", bn: "সাজেশন" },
  { id: "lost_found", label: "Lost & Found", bn: "হারানো-প্রাপ্তি" },
  { id: "tuition_jobs", label: "Tuition & Jobs", bn: "টিউশন/কাজ" },
  { id: "safety", label: "Safety & Power", bn: "সতর্কতা" },
] as const;

export type CommunityTopicId = (typeof COMMUNITY_TOPICS)[number]["id"];

export const PLACE_CATEGORIES = [
  { id: "all", label: "All Spots", bn: "সব জায়গা" },
  { id: "tea_snacks", label: "Tea & Snacks", bn: "চা-নাস্তা" },
  { id: "pharmacy", label: "Pharmacy", bn: "ফার্মেসি" },
  { id: "tailor_laundry", label: "Tailor & Laundry", bn: "দর্জি/লন্ড্রি" },
  { id: "repair_tech", label: "Repair & Tech", bn: "সার্ভিসিং" },
  { id: "tuition", label: "Tuition & Coaching", bn: "টিউশন" },
  { id: "grocery", label: "Grocery & Bazar", bn: "কাঁচাবাজার" },
] as const;

export type PlaceCategoryId = (typeof PLACE_CATEGORIES)[number]["id"];

export const CHAT_QUICK_REPLIES = [
  "আসসালামু আলাইকুম, এটি কি এখনো আছে?",
  "দাম কি একটু কমানো যাবে?",
  "আজ বিকেলে এলাকায় দেখা করা যাবে?",
  "Is this still available?",
  "Can we meet near the main gate?",
] as const;

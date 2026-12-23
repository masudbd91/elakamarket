# Elaka (এলাকা) — Architecture & Design

## Visual Design System

- **Design Movement**: Modern South Asian Civic Utility — crisp, airy neighborhood craft inspired by tactile paper tags, sunlit Bangladeshi verandas, and high-legibility mobile marketplace utility.
- **Core Principles**:
  1. **Immediate Local Grounding**: Every card shows neighborhood name and real distance (`450m`, `1.2 km`) so users always feel close to real neighbors.
  2. **One-Handed Portrait Clarity**: Generous tap targets (minimum 44pt), thumb-zone primary actions, bottom navigation, and zero visual clutter.
  3. **High-Trust Visual Cues**: Verified phone badge, 1-device binding notice, and the Elaka Trust Meter (`ভরসা স্কোর`) reassure buyers and sellers before they meet.
  4. **Bilingual Rhythm**: Clean English UI enhanced with natural Bangla labels (`এলাকা`, `বাজার`, `পাড়া`, `৳`) so urban and semi-urban Bangladeshi users feel immediately at home.
- **Color Philosophy**:
  - **Sky Blue `#2C99D6`** (Signature Brand Color): Evokes open daytime trust, clear communication, and civic dependability across primary actions, active tabs, neighborhood selectors, and verified trust elements.
  - **Cloud White `#F8FAFC`**: Clean, breathable mobile canvas that keeps user-uploaded product photography crisp and uncluttered in bright outdoor sunlight.
  - **Scarlet Red `#EB2F33`**: Warm Bangladeshi cultural energy reserved strictly for high-signal moments — favorite hearts, unread chat badges, urgent/free tags, live neighborhood beacons, and high-attention alerts.
- **Layout Paradigm**: Asymmetric feed-first portrait mobile stream with a sticky neighborhood header bar, horizontal pill filters, full-bleed media detail sheets, and thumb-anchored bottom action bars rather than rigid centered web grids.
- **Signature Elements**:
  1. **Dual-Neighborhood Switcher Pill**: Top-left header selector toggling between Primary Neighborhood, Nearby Secondary Neighborhood, or Both.
  2. **Elaka Trust Meter (`ভরসা ৩৬.৫°`)**: Horizontal trust gauge transitioning from Sky Blue to warm Scarlet Red as neighbor feedback grows.
  3. **Distance-Tagged Cards**: Compact location + Haversine distance metadata (`Dhanmondi · 450m`) paired with crisp `৳` BDT typography.
- **Interaction Philosophy**: Direct, frictionless, and reassuring — quick-reply Bangla/English chat chips reduce first-message hesitation, optimistic hearts give instant feedback, and destructive actions always confirm cleanly across native and web.
- **Animation**: Subtle, functional spring-free transitions (150–220ms opacity/scale press states, smooth tab switches, and celebratory badge reveal on first community contribution).
- **Typography System**: Native system sans-serif with Bengali script support (`System` / `Roboto` + `Noto Sans Bengali` on Android, `SF Pro` on iOS). Bold condensed numerals (`৳14,500`), medium-weight titles, and relaxed 1.45 line-height body copy for effortless Bangla + English legibility.
- **Brand Essence**: A verified neighborhood marketplace and community square for Bangladesh where real neighbors buy, sell, share updates, and discover local spots within walking distance — *Trustworthy, Neighborly, Direct*.
- **Brand Voice**: Warm, practical, and locally grounded.
  - Example 1: *"পাশের বাড়ির বিশ্বাসেই কেনাবেচা — Trade with verified neighbors right around your block."*
  - Example 2: *"এক ডিভাইস, এক নম্বর — One verified phone per device keeps your Elaka free from spam."*
- **Wordmark & Logo**: Geometric cloud-white location pin enclosing a neighborhood roof silhouette with a scarlet-red beacon dot inside, set on a full-bleed sky-blue square icon (`#2C99D6`).
- **Signature Brand Color**: **Elaka Sky Blue (`#2C99D6`)**.

---

## Technical Architecture

### Stack
- **Mobile & Web Client**: Expo SDK 58, Expo Router (file-based navigation), React Native, TypeScript, NativeWind v4, TanStack React Query, tRPC v11 client.
- **Backend Server**: Express + tRPC v11 (`server/`), Drizzle ORM (`drizzle/schema.ts`), MySQL/TiDB-compatible database (`DATABASE_URL`), S3-compatible object storage (`server/storage.ts` -> `/media/...`).
- **Ports**: Fixed Expo Metro/Web on `8081` and API server on `3000`.

### Responsive Web Shell
- The browser client reuses the existing Expo Router screens and tRPC data layer; it does not create a second backend, database, SMS adapter, or account system.
- At widths of 900px and above, `app/(tabs)/_layout.tsx` renders a persistent Elaka sidebar, bilingual navigation labels, a desktop action bar, and a centered content canvas.
- Below 900px, the browser uses a compact bottom navigation bar so the web experience remains comfortable on phones while retaining native Android/iOS tabs unchanged.
- The production Express container generates the Expo web bundle into `web-dist`, serves browser routes from the same `www.elakamarket.com` origin, and keeps `/api/*`, storage, and legal routes available.

### Health and Readiness Probes
- `GET /api/health` is the lightweight liveness probe. It only confirms that the Express process can answer and does not require or query MySQL.
- `GET /api/readiness` (also available as `/api/ready`) checks the required database dependency with `SELECT 1`. It returns `200` only when ready and `503` when the production `DATABASE_URL` is missing or the database cannot be reached.
- Probe responses expose only the liveness `ok` field or the readiness `ready` plus safe database state (`connected`, `not_configured`, or `unavailable`); they never include connection strings, credentials, or raw database errors. Non-production local/test servers may report ready without a configured database so frontend and route development remains usable.

### Identity & 1-Device-1-Phone Architecture
- On first launch, the device generates a persistent random `deviceId` stored in `expo-secure-store` (native) or `localStorage` (web).
- Onboarding requires a valid Bangladeshi mobile number (`+8801[3-9]XXXXXXXX`) verified via a 6-digit OTP (`phoneOtps` table).
- **Strict 1-Phone-Per-Device Enforcement** in `elakaUsers`:
  - `phone` is `UNIQUE`.
  - `deviceId` is `UNIQUE`.
  - Server rejects registering a second phone number on an already-bound device (`DEVICE_ALREADY_BOUND`) and rejects registering an already-bound phone number on a different device (`PHONE_BOUND_TO_OTHER_DEVICE`).
- After OTP verification, the backend issues a durable session token stored in `elakaSessions` and saved on the device (`x-elaka-session` header). Subsequent opens restore the verified user automatically without re-login.
- **SMS Delivery Mode**: Uses a pluggable SMS adapter on the server. When no external Bangladesh SMS provider key (e.g., SSL Wireless / BulkSMSBD / Twilio) is configured, runs in transparent Preview OTP mode returning the code to the client for end-to-end testing while keeping OTP verification real against MySQL.

### Two Nearby Neighborhoods Model
- Seeded catalog of 24 major Bangladeshi neighborhoods (`neighborhoods` table) with real latitude/longitude coordinates, English + Bangla names, and cities (Dhaka, Chattogram, Sylhet).
- Users verify/select one **Primary Neighborhood** and may connect up to **one Secondary Nearby Neighborhood** within an 8 km radius (calculated via Haversine distance on both server and client).
- Feeds (Marketplace, Community, Nearby Places) filter by the user's selected scope (`primary`, `secondary`, or `both`) and attach real calculated distances (`m` / `km`).

### Database Schema (`drizzle/schema.ts`)
- `users` (preserved starter table)
- `neighborhoods` — Bangladeshi neighborhoods with lat/lng, Bangla & English names, city
- `elakaUsers` — Phone-verified, device-bound accounts with trust score and up to 2 connected neighborhood IDs
- `phoneOtps` — Short-lived OTP verification challenges bound to phone + deviceId
- `elakaSessions` — Persistent session tokens for verified devices
- `listings` — Hyper-local marketplace items with category, price (BDT), negotiable/free flags, condition, status (`available` | `reserved` | `sold`), imageUrl, meetupLandmark, neighborhoodId, viewsCount
- `listingFavorites` — Saved/hearted items per user
- `communityPosts` — Neighborhood stories, recommendations, alerts, lost & found, tuition/jobs
- `communityLikes` — Post likes/helpful reactions
- `communityComments` — Threaded comments on community posts
- `localPlaces` — Nearby neighborhood businesses & spots (tea stalls, pharmacies, tailors, repair shops, coaching, groceries)
- `chatThreads` — Contextual conversations anchored to a listing between buyer and seller
- `chatMessages` — Persistent messages in each chat thread

### Navigation & Directory Layout
- `app/_layout.tsx` — Root providers (`ElakaAuthProvider`, tRPC, React Query, Theme) + onboarding gate
- `app/onboarding.tsx` — Phone number entry, OTP verification, display name, and 2-nearby-neighborhood setup
- `app/(tabs)/_layout.tsx` — 5-tab bar: Home (`index`), Community (`community`), Nearby (`nearby`), Chats (`chats`), My Elaka (`profile`)
- `app/listing/[id].tsx` — Listing detail, seller trust meter, favorite, status control, and contextual chat launch
- `app/create-listing.tsx` — Create new marketplace listing with photo upload to Manus Storage
- `app/post/[id].tsx` — Community post detail with likes, comments, and badge unlock celebration
- `app/create-post.tsx` — Create new neighborhood community post
- `app/chat/[id].tsx` — Listing-anchored chat room with Bangla/English quick replies & meetup safety banner
- `app/neighborhoods.tsx` — Manage Primary & Secondary Nearby Neighborhoods (max 2, 8 km proximity rule)
- `app/legal.tsx` — Privacy Policy, Terms of Use, Meetup Safety, and Account Deletion workflow (Google Play compliant)

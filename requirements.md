# Elaka (এলাকা) — Product Requirements

## Core Product Identity
- **Product Name**: Elaka (এলাকা) — a hyper-local marketplace and community mobile app built specifically for Bangladesh.
- **Visual Identity**: Primary Sky Blue (`#2C99D6`), Canvas Cloud White (`#F8FAFC`), Accent Scarlet Red (`#EB2F33`), with Bangla-friendly bilingual UI copy and BDT (`৳`) pricing.
- **Web Availability**: The same Elaka experience must be usable from a phone, tablet, laptop, or desktop browser without requiring an app download.

## Functional Requirements
1. **Phone-Number Only, Once-Per-Device Identity**:
   - Users register and authenticate exclusively with a Bangladeshi phone number (`+8801[3-9]XXXXXXXX`) verified by OTP.
   - Each device is bound to one phone number; a device cannot create or switch to a second phone account, and a phone number cannot be claimed on a second device without account deletion/reset.
   - Verification happens once on first setup and persists seamlessly across app launches.
2. **Up To 2 Nearby Verified Neighborhoods**:
   - Users select their Primary Neighborhood (with location-assisted suggestion or search across Bangladeshi areas).
   - Users may connect 1 additional Secondary Neighborhood located nearby (within 8 km of the Primary Neighborhood).
   - Users can switch active viewing scope between Primary, Secondary, or Both connected neighborhoods from the app header and manage them anytime.
3. **Hyper-Local Marketplace (Home Feed)**:
   - Browse listings scoped to connected neighborhoods with real distance tags (`m`/`km`), relative time, BDT price (`৳`) or Free (`ফ্রি`), and availability status (`Available`, `Reserved`, `Sold`).
   - Filter by category, price/free, and search keywords.
   - View full listing details including photo, seller Trust Score (`ভরসা স্কোর`), condition, meetup landmark, favorite toggle, and direct Chat CTA.
   - Create new listings with photo upload (or device photo selection), title, category, price/free, negotiable toggle, condition, neighborhood, and meetup spot.
   - Sellers can mark their own listings as `Available`, `Reserved`, or `Sold`.
4. **Bangladesh Community Feed (পাড়া)**:
   - Browse neighborhood posts across local topics (News, Recommendations, Lost & Found, Tuition & Jobs, Safety & Power).
   - Create new community posts, toggle likes/helpful reactions, and reply in comment threads.
   - Celebrate first community contribution with a neighbor badge confirmation.
5. **Nearby Local Discovery (আশেপাশে)**:
   - Visual distance-aware neighborhood map paired with a filterable directory of nearby local businesses and essentials (Tea & Snacks, Pharmacy, Tailor & Laundry, Repair & Tech, Tuition, Grocery).
   - Allow neighbors to add new local place recommendations.
6. **Contextual Neighborhood Chat (চ্যাট)**:
   - Start a private chat directly from any marketplace listing, keeping item summary pinned at the top of the conversation.
   - Provide one-tap Bangla & English quick-reply chips and a local meetup safety reminder.
   - Persist all threads and messages in the database with unread indicators.
7. **User Profile & Trust (আমার এলাকা)**:
   - Display verified phone identity, device-bound status, editable display name, and Elaka Trust Meter (`ভরসা মিটার`).
   - Quick access to My Listings, Saved Favorites, My Community Posts, and Connected Neighborhoods.
   - Built-in Privacy Policy, Terms of Use, Meetup Safety Guidelines, and self-service Account & Data Deletion (required for Google Play Store compliance).
8. **Google Play Store Launch Preparation**:
   - Complete Android manifest/config metadata (`version`, `versionCode`, minimal permissions, adaptive launcher icons, splash screen, `logoUrl`).
   - Deliver a clear, step-by-step Play Store publishing guide (`PLAY_STORE_GUIDE.md`) covering Manus Dashboard AAB build, Bangladesh SMS gateway hookup, Play Console setup, Data Safety declarations, closed testing, and production release.

## Web Version Requirements
9. **Responsive Web Shell**:
   - Use the same phone OTP identity, neighborhoods, marketplace, community, nearby map, chat, media storage, and account deletion capabilities as the Android app.
   - Use a desktop sidebar at wide widths and a mobile web bottom navigation at narrow widths.
   - Keep public legal pages available at `/privacy`, `/terms`, and `/account-deletion` on `www.elakamarket.com`.
   - Preserve the Elaka brand colors, bilingual labels, distance tags, BDT formatting, and verified-neighbor trust cues.

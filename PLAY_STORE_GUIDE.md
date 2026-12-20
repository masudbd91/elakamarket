# Elaka (এলাকা) — Complete Google Play Store Publishing Guide

This guide covers everything already prepared in your Elaka project and walks you step-by-step through the remaining actions you complete under your own Google Play Console and SMS provider accounts.

---

## Part 1: Already Completed in Your Elaka Project

| Play Store Requirement | Status in Elaka |
| --- | --- |
| Android Package Name & Scheme | Configured in `app.config.ts` (`space.manus.elaka.t115047349680368`) |
| App Version & Android `versionCode` | Set to `version: "1.0.0"` and `android.versionCode: 1` |
| Minimum Android SDK & ABIs | `minSdkVersion: 24`, both `armeabi-v7a` and `arm64-v8a` |
| Adaptive Launcher Icons & Splash | All 6 PNG assets generated (`icon.png`, `android-icon-foreground/background/monochrome.png`, `splash-icon.png`, `favicon.png`) in `#2C99D6`, `#F8FAFC`, `#EB2F33` |
| Minimal Permissions | Only `POST_NOTIFICATIONS` and `ACCESS_COARSE_LOCATION` (easiest Play review) |
| Phone-Only Once-Per-Device Identity | Enforced in MySQL (`UNIQUE phone` + `UNIQUE deviceId`) with persistent device sessions |
| Up to 2 Nearby Neighborhoods | Enforced on server & UI (8 km Haversine proximity rule across 25 Bangladeshi areas) |
| In-App Privacy Policy, Terms & Account Deletion | Built directly into `My Elaka → Privacy Policy` and `Delete Account & Unbind This Device` (mandatory for Google Play approval) |

---

## Part 2: Steps You Complete Before Submitting to Google Play

### Step 1: Connect a Live Bangladesh SMS OTP Provider (Recommended Before Public Launch)
Right now Elaka's OTP flow runs in **Preview OTP Mode** (displaying the 6-digit code in-app so you and early testers can verify end-to-end without SMS fees). Before public launch in Bangladesh:

1. Sign up with a BTRC-compliant Bangladesh SMS gateway such as **SSL Wireless**, **BulkSMSBD**, **Alpha SMS**, or **Twilio**.
2. Obtain your HTTP send endpoint URL and API key/token.
3. In the **Manus Dashboard → Settings → Secrets**, add:
   - `BANGLADESH_SMS_API_URL` (your gateway's JSON SMS send URL)
   - `BANGLADESH_SMS_API_KEY` (your Bearer API key)
4. Publish/redeploy the backend from the Manus Dashboard so the live API server sends real SMS OTPs automatically (zero code changes needed if your endpoint accepts `{ to, message }`, or adapt `sendOtpSmsOrPreview` in `server/elaka-router.ts` to match your provider's exact JSON fields).

### Step 2: Publish Your Backend & Build Your Android `.aab` (and Test `.apk`) in Manus Dashboard
Do **not** run manual `eas build` commands outside Manus Dashboard, so Manus keeps your Android upload signing key consistent across all future updates.

1. Open your **Elaka** project in the **Manus Dashboard**.
2. Click **Publish** to make your live production backend API online (your installed Android app talks to this published API).
3. Go to **Mobile Build** in the Manus Dashboard:
   - First build an **Android APK (Personal Use)** and install it on your own Android phone to verify phone onboarding, 2-neighborhood switching, posting, and chat on a real device.
   - Next build an **Android AAB (Google Play)** — download the `.aab` file when the build finishes.

### Step 3: Create Your Google Play Developer Account (From Bangladesh)
1. Visit [Google Play Console](https://play.google.com/console) and sign in with the Google account you want to own Elaka.
2. Pay the **one-time $25 USD** registration fee using a dual-currency Bangladeshi Visa/Mastercard (with international e-commerce enabled).
3. Complete Google's identity verification using your Bangladesh **NID** or **Passport** and a matching utility/bank address document (usually approved within 1–3 business days).

### Step 4: Create the App & Fill Store Listing Copy
In Play Console, click **Create app** and enter:
- **App name**: `Elaka — Local Buy, Sell & Community` (or `Elaka (এলাকা): Local Marketplace`)
- **Default language**: English (United States) — you can also add a Bengali (`bn-BD`) translation in Store Listing later.
- **App or game**: App · **Free**
- **Short description (≤ 80 chars)**:
  `Buy, sell & connect with verified neighbors across 2 nearby areas in Bangladesh.`
- **Full description**:
  > Elaka (এলাকা) is Bangladesh’s hyper-local marketplace and neighborhood community app.
  >
  > • ONE PHONE, ONE DEVICE: Every account is verified with a Bangladeshi mobile number once per device to keep your neighborhood free from spam and fake sellers.
  > • CONNECT 2 NEARBY NEIGHBORHOODS: Pick your primary area and connect one nearby neighborhood within 8 km across Dhaka, Chattogram, and Sylhet.
  > • BUY, SELL & SHARE LOCALLY IN BDT (৳): Post preloved items or free giveaways in seconds and meet face-to-face at familiar local landmarks.
  > • NEIGHBORHOOD COMMUNITY (পাড়া): Share local news, power/utility updates, tuition & job requests, lost & found notices, and trusted recommendations.
  > • NEARBY MAP & SAFE CHAT: Discover neighborhood tea stalls, pharmacies, tailors, and repair shops, and chat directly with neighbors around each listing.

### Step 5: Prepare Store Graphics
Upload these assets in Play Console → **Main store listing**:
- **App icon (512 × 512 PNG)**: Resize `/assets/images/icon.png` to 512 × 512 (already full-bleed square, no baked-in rounded corners).
- **Feature graphic (1024 × 500 PNG)**: Sky Blue (`#2C99D6`) banner featuring the Elaka mark and headline *"Elaka · এলাকা — Your Verified Neighborhood in Bangladesh"*.
- **Phone screenshots (at least 4–6)**: Capture portrait screenshots from your Android APK showing:
  1. Phone Onboarding & 2 Nearby Neighborhoods
  2. Home Marketplace Feed (BDT prices & distances)
  3. Listing Detail with Trust Meter
  4. Community Story Feed (পাড়া)
  5. Nearby Discovery Map (আশেপাশে)
  6. Contextual Neighbor Chat

### Step 6: Complete App Content, Privacy & Data Safety Declarations
In Play Console → **Policy → App content**, fill out:
1. **Privacy Policy URL**: Host a public HTTPS page with the exact text from `app/legal.tsx` (you can host it on your domain or a simple public webpage) and paste its URL here.
2. **Account Deletion URL**: Provide a short public webpage explaining users can delete immediately inside the app via *My Elaka → Delete Account & Unbind This Device* (or email your support address).
3. **Data Safety Form**:
   - **Data collected**: Phone number (Account management, Fraud prevention & security), Approximate location (App functionality — neighborhood discovery), User-generated photos/messages/posts (App functionality).
   - **Data shared with third parties**: No.
   - **Encrypted in transit**: Yes.
   - **Users can request data deletion**: Yes (in-app deletion already implemented!).
4. **Content Rating (IARC)**: Complete the questionnaire (Users interact, share approximate location -> typically rated **Teen / 12+** like Karrot).
5. **Target Audience**: 18+ (or 13+ with parental guidance — avoid selecting under-13 to skip Families Policy restrictions).
6. **App Access**: Provide Play Store reviewers with one test Bangladeshi number (or enable Preview OTP mode during review) and clear instructions in the reviewer notes so Google's automated & human testers can pass the OTP screen easily!

### Step 7: Closed Testing (12 Testers for 14 Days) → Production Rollout
For new **personal** Google Play Developer accounts created after November 2023, Google requires a **Closed Test** before Production access:
1. Go to **Testing → Closed testing**, create a track, and upload your `.aab` from Manus Dashboard.
2. Add at least **12 Android testers** (friends/family in Bangladesh) by their Google Play email addresses, share the opt-in link, and have them install and use the app continuously for **14 days**.
3. After 14 days, click **Apply for production** in Play Console, answer the short testing questions, and once approved, promote your `.aab` to **Production** targeting **Bangladesh** (and any other countries you choose)!

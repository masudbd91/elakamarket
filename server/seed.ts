import { eq } from "drizzle-orm";
import {
  communityComments,
  communityPosts,
  elakaUsers,
  listings,
  localPlaces,
  neighborhoods,
  seedMeta,
} from "../drizzle/schema";
import { getDb } from "./db";

const SEED_VERSION_KEY = "elaka_bd_seed_v1";

const SEED_IMAGES = {
  bicycle: "/manus-storage/public/async-images/XUhIlHhw9J3QhKmqCZNGjS/image-1.webp",
  desk: "/manus-storage/public/async-images/XUhIlHhw9J3QhKmqCZNGjS/image-2.webp",
  phone: "/manus-storage/public/async-images/XUhIlHhw9J3QhKmqCZNGjS/image-3.webp",
  saree: "/manus-storage/public/async-images/XUhIlHhw9J3QhKmqCZNGjS/image-4.webp",
  fan: "/manus-storage/public/async-images/XUhIlHhw9J3QhKmqCZNGjS/image-5.webp",
  books: "/manus-storage/public/async-images/5DqXaB6EdMmyzHwqBm77fn/image-1.webp",
  kettle: "/manus-storage/public/async-images/5DqXaB6EdMmyzHwqBm77fn/image-2.webp",
  lake: "/manus-storage/public/async-images/5DqXaB6EdMmyzHwqBm77fn/image-3.webp",
} as const;

export const BANGLADESH_NEIGHBORHOODS = [
  { slug: "dhanmondi", nameEn: "Dhanmondi", nameBn: "ধানমন্ডি", city: "Dhaka", zone: "Dhaka South", lat: 23.7465, lng: 90.376, landmark: "Dhanmondi Lake Rabindra Sarobar" },
  { slug: "kalabagan", nameEn: "Kalabagan", nameBn: "কলাবাগান", city: "Dhaka", zone: "Dhaka South", lat: 23.7486, lng: 90.3822, landmark: "Kalabagan Krira Chakra Field" },
  { slug: "lalmatia", nameEn: "Lalmatia", nameBn: "লালমাটিয়া", city: "Dhaka", zone: "Dhaka North", lat: 23.7574, lng: 90.3695, landmark: "Lalmatia Block D Park" },
  { slug: "mohammadpur", nameEn: "Mohammadpur", nameBn: "মোহাম্মদপুর", city: "Dhaka", zone: "Dhaka North", lat: 23.7658, lng: 90.3586, landmark: "Town Hall Market Circle" },
  { slug: "green-road", nameEn: "Green Road", nameBn: "গ্রিন রোড", city: "Dhaka", zone: "Dhaka South", lat: 23.7512, lng: 90.3868, landmark: "Labaid More" },
  { slug: "panthapath", nameEn: "Panthapath", nameBn: "পান্থপথ", city: "Dhaka", zone: "Dhaka North", lat: 23.7528, lng: 90.3886, landmark: "Bashundhara City Gate" },
  { slug: "farmgate", nameEn: "Farmgate", nameBn: "ফার্মগেট", city: "Dhaka", zone: "Dhaka North", lat: 23.7571, lng: 90.3899, landmark: "Ananda Cinema More" },
  { slug: "mirpur-10", nameEn: "Mirpur 10", nameBn: "মিরপুর ১০", city: "Dhaka", zone: "Dhaka North", lat: 23.8069, lng: 90.3687, landmark: "Mirpur 10 Metro Station" },
  { slug: "mirpur-12", nameEn: "Mirpur 12", nameBn: "মিরপুর ১২", city: "Dhaka", zone: "Dhaka North", lat: 23.8282, lng: 90.3641, landmark: "Mirpur 12 Bus Stand" },
  { slug: "pallabi", nameEn: "Pallabi", nameBn: "পল্লবী", city: "Dhaka", zone: "Dhaka North", lat: 23.8225, lng: 90.3654, landmark: "Pallabi Metro Gate" },
  { slug: "shewrapara", nameEn: "Shewrapara", nameBn: "শেওড়াপাড়া", city: "Dhaka", zone: "Dhaka North", lat: 23.7909, lng: 90.3752, landmark: "Shewrapara Metro Pillar" },
  { slug: "banani", nameEn: "Banani", nameBn: "বনানী", city: "Dhaka", zone: "Dhaka North", lat: 23.7937, lng: 90.4066, landmark: "Banani Road 11 Bridge" },
  { slug: "gulshan-1", nameEn: "Gulshan 1", nameBn: "গুলশান ১", city: "Dhaka", zone: "Dhaka North", lat: 23.7808, lng: 90.4169, landmark: "Gulshan 1 DCC Circle" },
  { slug: "gulshan-2", nameEn: "Gulshan 2", nameBn: "গুলশান ২", city: "Dhaka", zone: "Dhaka North", lat: 23.7949, lng: 90.4143, landmark: "Gulshan 2 Circle" },
  { slug: "baridhara", nameEn: "Baridhara", nameBn: "বারিধারা", city: "Dhaka", zone: "Dhaka North", lat: 23.8054, lng: 90.4227, landmark: "Baridhara Park Gate" },
  { slug: "bashundhara-ra", nameEn: "Bashundhara R/A", nameBn: "বসুন্ধরা আবাসিক", city: "Dhaka", zone: "Dhaka North", lat: 23.8191, lng: 90.4526, landmark: "Bashundhara Main Gate" },
  { slug: "badda", nameEn: "Badda", nameBn: "বাড্ডা", city: "Dhaka", zone: "Dhaka North", lat: 23.7805, lng: 90.4267, landmark: "Badda Link Road" },
  { slug: "rampura", nameEn: "Rampura", nameBn: "রামপুরা", city: "Dhaka", zone: "Dhaka North", lat: 23.7618, lng: 90.4209, landmark: "Rampura Bridge" },
  { slug: "khilgaon", nameEn: "Khilgaon", nameBn: "খিলগাঁও", city: "Dhaka", zone: "Dhaka South", lat: 23.7519, lng: 90.4256, landmark: "Khilgaon Taltola City Corp" },
  { slug: "uttara-7", nameEn: "Uttara Sector 7", nameBn: "উত্তরা সেক্টর ৭", city: "Dhaka", zone: "Dhaka North", lat: 23.8693, lng: 90.4001, landmark: "Sector 7 Lake Park" },
  { slug: "uttara-11", nameEn: "Uttara Sector 11", nameBn: "উত্তরা সেক্টর ১১", city: "Dhaka", zone: "Dhaka North", lat: 23.8759, lng: 90.3886, landmark: "Zamzam Tower More" },
  { slug: "wari", nameEn: "Wari", nameBn: "ওয়ারী", city: "Dhaka", zone: "Dhaka South", lat: 23.7175, lng: 90.4184, landmark: "Rankin Street" },
  { slug: "agrabad", nameEn: "Agrabad", nameBn: "আগ্রাবাদ", city: "Chattogram", zone: "Chattogram City", lat: 22.3239, lng: 91.8123, landmark: "Agrabad Badamtoli Circle" },
  { slug: "gec-circle", nameEn: "GEC Circle", nameBn: "জিইসি মোড়", city: "Chattogram", zone: "Chattogram City", lat: 22.3591, lng: 91.8215, landmark: "GEC Convention Gate" },
  { slug: "zindabazar", nameEn: "Zindabazar", nameBn: "জিন্দাবাজার", city: "Sylhet", zone: "Sylhet City", lat: 24.8949, lng: 91.8687, landmark: "Zindabazar Point" },
] as const;

let seedPromise: Promise<void> | null = null;

export async function ensureElakaSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = runSeed().catch((err) => {
    console.error("[Seed] Failed to seed Elaka data:", err);
    seedPromise = null;
  });
  return seedPromise;
}

async function runSeed(): Promise<void> {
  const db = await getDb();
  if (!db) return;

  const existing = await db
    .select()
    .from(seedMeta)
    .where(eq(seedMeta.key, SEED_VERSION_KEY))
    .limit(1);

  if (existing.length > 0) {
    return;
  }

  // 1. Insert neighborhoods idempotently
  for (const n of BANGLADESH_NEIGHBORHOODS) {
    await db
      .insert(neighborhoods)
      .values({ ...n })
      .onDuplicateKeyUpdate({ set: { nameBn: n.nameBn, landmark: n.landmark } });
  }

  const allNeighborhoods = await db.select().from(neighborhoods);
  const bySlug = new Map(allNeighborhoods.map((n) => [n.slug, n.id]));

  const nid = (slug: string) => bySlug.get(slug) ?? allNeighborhoods[0]!.id;

  // 2. Insert realistic Bangladesh neighbor seed accounts
  const seedUsersData = [
    {
      phone: "+8801711000101",
      deviceId: "seed-device-tahmid-01",
      displayName: "Tahmid Rahman",
      avatarColor: "#2C99D6",
      trustScoreTenths: 428,
      primaryNeighborhoodId: nid("dhanmondi"),
      secondaryNeighborhoodId: nid("kalabagan"),
    },
    {
      phone: "+8801811000102",
      deviceId: "seed-device-nusrat-02",
      displayName: "Nusrat Jahan",
      avatarColor: "#EB2F33",
      trustScoreTenths: 405,
      primaryNeighborhoodId: nid("lalmatia"),
      secondaryNeighborhoodId: nid("mohammadpur"),
    },
    {
      phone: "+8801911000103",
      deviceId: "seed-device-rafiq-03",
      displayName: "Rafiqul Islam",
      avatarColor: "#1E7CB3",
      trustScoreTenths: 389,
      primaryNeighborhoodId: nid("mirpur-10"),
      secondaryNeighborhoodId: nid("shewrapara"),
    },
    {
      phone: "+8801611000104",
      deviceId: "seed-device-farhana-04",
      displayName: "Farhana Akter",
      avatarColor: "#0F766E",
      trustScoreTenths: 441,
      primaryNeighborhoodId: nid("banani"),
      secondaryNeighborhoodId: nid("gulshan-1"),
    },
    {
      phone: "+8801511000105",
      deviceId: "seed-device-mahmud-05",
      displayName: "Mahmudul Hasan",
      avatarColor: "#D97706",
      trustScoreTenths: 374,
      primaryNeighborhoodId: nid("uttara-7"),
      secondaryNeighborhoodId: nid("uttara-11"),
    },
    {
      phone: "+8801711000106",
      deviceId: "seed-device-sadia-06",
      displayName: "Sadia Afrin",
      avatarColor: "#7C3AED",
      trustScoreTenths: 416,
      primaryNeighborhoodId: nid("kalabagan"),
      secondaryNeighborhoodId: nid("dhanmondi"),
    },
  ];

  for (const [index, u] of seedUsersData.entries()) {
    await db
      .insert(elakaUsers)
      .values({
        ...u,
        publicUserId: `ELK-${String(index + 1).padStart(6, "0")}`,
        activeScope: "both",
        firstBadgeUnlocked: true,
        isSeedAccount: true,
      })
      .onDuplicateKeyUpdate({ set: { displayName: u.displayName } });
  }

  const seededUsers = await db.select().from(elakaUsers);
  const uid = (phone: string) =>
    seededUsers.find((u) => u.phone === phone)?.id ?? seededUsers[0]!.id;

  const tahmidId = uid("+8801711000101");
  const nusratId = uid("+8801811000102");
  const rafiqId = uid("+8801911000103");
  const farhanaId = uid("+8801611000104");
  const mahmudId = uid("+8801511000105");
  const sadiaId = uid("+8801711000106");

  // 3. Seed authentic Bangladesh marketplace listings
  const existingListings = await db.select().from(listings).limit(1);
  if (existingListings.length === 0) {
    const now = Date.now();
    await db.insert(listings).values([
      {
        sellerId: tahmidId,
        neighborhoodId: nid("dhanmondi"),
        title: "Phoenix Hybrid Commuter Bicycle (26-inch)",
        description:
          "Used lightly for morning rides around Dhanmondi Lake. Smooth gears, fresh brake pads, and sturdy front basket mount. Selling because I'm relocating to Uttara next month.",
        category: "vehicles",
        priceBdt: 9500,
        isFree: false,
        isNegotiable: true,
        condition: "like_new",
        status: "available",
        imageUrl: SEED_IMAGES.bicycle,
        meetupLandmark: "Rabindra Sarobar Gate, Dhanmondi 8/A",
        viewsCount: 48,
        createdAt: new Date(now - 25 * 60 * 1000),
      },
      {
        sellerId: nusratId,
        neighborhoodId: nid("lalmatia"),
        title: "Solid Segun Wood Study Desk + Chair Set",
        description:
          "Handcrafted Bangladeshi teak (Segun) study table with drawer and matching wooden chair. Zero termite issues, clean polish. Ideal for university students or home office.",
        category: "furniture",
        priceBdt: 7200,
        isFree: false,
        isNegotiable: true,
        condition: "good",
        status: "available",
        imageUrl: SEED_IMAGES.desk,
        meetupLandmark: "Lalmatia Block D Aarong Alley",
        viewsCount: 64,
        createdAt: new Date(now - 90 * 60 * 1000),
      },
      {
        sellerId: sadiaId,
        neighborhoodId: nid("kalabagan"),
        title: "Handloom Dhakai Jamdani Saree (Sky Blue & Red)",
        description:
          "Worn once for a family Boishakh gathering. Authentic half-silk cotton blend with neat scarlet geometric motifs. Comes freshly ironed and folded.",
        category: "fashion",
        priceBdt: 4800,
        isFree: false,
        isNegotiable: false,
        condition: "like_new",
        status: "available",
        imageUrl: SEED_IMAGES.saree,
        meetupLandmark: "Kalabagan Krira Chakra Bus Stop",
        viewsCount: 83,
        createdAt: new Date(now - 3 * 60 * 60 * 1000),
      },
      {
        sellerId: farhanaId,
        neighborhoodId: nid("banani"),
        title: "Samsung Galaxy A55 5G (8/256GB) with Box & Charger",
        description:
          "Official BD warranty expired last month. Zero scratches, always used with tempered glass. Original box, cable, and cash memo included. Meet in person to check IMEI.",
        category: "electronics",
        priceBdt: 31500,
        isFree: false,
        isNegotiable: true,
        condition: "like_new",
        status: "available",
        imageUrl: SEED_IMAGES.phone,
        meetupLandmark: "Banani Road 11 North End Cafe",
        viewsCount: 112,
        createdAt: new Date(now - 4 * 60 * 60 * 1000),
      },
      {
        sellerId: rafiqId,
        neighborhoodId: nid("mirpur-10"),
        title: "Defender 16-inch Rechargeable Stand Fan (Load-Shedding Backup)",
        description:
          "Runs 5–6 hours on medium speed during power cuts. Battery replaced 4 months ago with genuine 12V dry cell. Quiet motor, great for study room.",
        category: "home",
        priceBdt: 3600,
        isFree: false,
        isNegotiable: true,
        condition: "good",
        status: "available",
        imageUrl: SEED_IMAGES.fan,
        meetupLandmark: "Mirpur 10 Metro Gate B",
        viewsCount: 71,
        createdAt: new Date(now - 6 * 60 * 60 * 1000),
      },
      {
        sellerId: tahmidId,
        neighborhoodId: nid("dhanmondi"),
        title: "HSC Science Complete Books + Casio fx-991EX (Free for Student)",
        description:
          "Physics, Chemistry, Higher Math textbooks with clean chapter notes and working Casio scientific calculator. Giving away free to any HSC candidate in Dhanmondi or Kalabagan.",
        category: "free",
        priceBdt: 0,
        isFree: true,
        isNegotiable: false,
        condition: "good",
        status: "available",
        imageUrl: SEED_IMAGES.books,
        meetupLandmark: "Dhanmondi 27 Meena Bazar Front",
        viewsCount: 95,
        createdAt: new Date(now - 8 * 60 * 60 * 1000),
      },
      {
        sellerId: nusratId,
        neighborhoodId: nid("mohammadpur"),
        title: "Stainless Steel Electric Kettle (1.8L) + 2 Tea Mugs",
        description:
          "Boils water in 2 minutes, auto shut-off works properly. Moving to a furnished flat so passing along our extra kettle and two ceramic mugs.",
        category: "home",
        priceBdt: 1150,
        isFree: false,
        isNegotiable: false,
        condition: "like_new",
        status: "reserved",
        imageUrl: SEED_IMAGES.kettle,
        meetupLandmark: "Mohammadpur Town Hall Super Market",
        viewsCount: 39,
        createdAt: new Date(now - 12 * 60 * 60 * 1000),
      },
      {
        sellerId: mahmudId,
        neighborhoodId: nid("uttara-7"),
        title: "Solid Teak Study Table for Sector 7/11 Neighbors",
        description:
          "Compact 4ft study desk with cable grommet and side shelf. Easy to carry on a CNG or van within Uttara.",
        category: "furniture",
        priceBdt: 5400,
        isFree: false,
        isNegotiable: true,
        condition: "good",
        status: "available",
        imageUrl: SEED_IMAGES.desk,
        meetupLandmark: "Uttara Sector 7 Lake Park Gate",
        viewsCount: 29,
        createdAt: new Date(now - 18 * 60 * 60 * 1000),
      },
    ]);
  }

  // 4. Seed Bangladesh community posts & starter comments
  const existingPosts = await db.select().from(communityPosts).limit(1);
  if (existingPosts.length === 0) {
    const now = Date.now();
    await db.insert(communityPosts).values([
      {
        authorId: tahmidId,
        neighborhoodId: nid("dhanmondi"),
        topic: "news",
        title: "Morning walking group at Dhanmondi Lake (6:30 AM)",
        body: "We've been doing a 4 km brisk walk from Road 8 bridge to Rabindra Sarobar every morning. Neighbors from Dhanmondi, Kalabagan, and Lalmatia are welcome — we grab lemon tea together after!",
        imageUrl: SEED_IMAGES.lake,
        createdAt: new Date(now - 40 * 60 * 1000),
      },
      {
        authorId: sadiaId,
        neighborhoodId: nid("kalabagan"),
        topic: "recommendations",
        title: "Reliable AC servicing technician near Kalabagan / Green Road?",
        body: "Summer humidity is kicking in and our split AC needs a thorough water wash and gas check. Anyone have a trustworthy local technician who charges fairly without hidden fees?",
        imageUrl: null,
        createdAt: new Date(now - 3 * 60 * 60 * 1000),
      },
      {
        authorId: nusratId,
        neighborhoodId: nid("lalmatia"),
        topic: "safety",
        title: "DESCO maintenance schedule notice for Block C & D",
        body: "Just heard from the local substation line team that there may be a 90-minute maintenance shutdown tomorrow between 9:00 AM and 10:30 AM. Please charge IPS and power banks tonight.",
        imageUrl: null,
        createdAt: new Date(now - 5 * 60 * 60 * 1000),
      },
      {
        authorId: rafiqId,
        neighborhoodId: nid("mirpur-10"),
        topic: "tuition_jobs",
        title: "Looking for BUET/DU Math & Physics tutor (Class 10, English Version)",
        body: "3 days a week near Mirpur 10 Metro Gate. Prefer someone living in Mirpur or Shewrapara so commuting is easy. Honorarium ৳7,000/month. Please comment below.",
        imageUrl: null,
        createdAt: new Date(now - 7 * 60 * 60 * 1000),
      },
      {
        authorId: farhanaId,
        neighborhoodId: nid("banani"),
        topic: "lost_found",
        title: "Found a brown leather cardholder near Banani Road 11 bridge",
        body: "Picked up a slim brown cardholder with a Metro Rapid Pass inside around 5:15 PM today. Left my contact with the pharmacy counter beside the bridge — comment with the last 4 digits of the pass to claim.",
        imageUrl: null,
        createdAt: new Date(now - 10 * 60 * 60 * 1000),
      },
    ]);

    const insertedPosts = await db.select().from(communityPosts);
    if (insertedPosts.length >= 2) {
      await db.insert(communityComments).values([
        {
          postId: insertedPosts[0]!.id,
          authorId: sadiaId,
          body: "Count me in from tomorrow! I usually jog near Road 7 anyway.",
          createdAt: new Date(now - 20 * 60 * 1000),
        },
        {
          postId: insertedPosts[1]!.id,
          authorId: tahmidId,
          body: "Try Kamal Bhai from Kalabagan 1st Lane — he cleaned two units for us last month for ৳800 each, very neat work.",
          createdAt: new Date(now - 2 * 60 * 60 * 1000),
        },
      ]);
    }
  }

  // 5. Seed nearby local Bangladesh businesses & meetup landmarks
  const existingPlaces = await db.select().from(localPlaces).limit(1);
  if (existingPlaces.length === 0) {
    await db.insert(localPlaces).values([
      {
        neighborhoodId: nid("dhanmondi"),
        addedByUserId: tahmidId,
        name: "Rabindra Sarobar Mama'r Cha & Singara",
        category: "tea_snacks",
        address: "Dhanmondi Road 8/A Lake Walkway",
        openHours: "6:30 AM – 10:30 PM",
        phoneHint: "Cash / bKash accepted",
        description: "Famous malai cha, crispy evening singara, and a bright public spot where neighbors safely hand off marketplace items.",
        lat: 23.7458,
        lng: 90.3774,
        ratingTenths: 48,
        reviewsCount: 34,
      },
      {
        neighborhoodId: nid("dhanmondi"),
        addedByUserId: sadiaId,
        name: "Lazz Pharma Dhanmondi 27",
        category: "pharmacy",
        address: "House 14, Road 27, Dhanmondi",
        openHours: "Open 24 Hours",
        phoneHint: "01711-002700",
        description: "24/7 authentic medicines, baby essentials, and blood pressure check desk.",
        lat: 23.7519,
        lng: 90.3741,
        ratingTenths: 47,
        reviewsCount: 52,
      },
      {
        neighborhoodId: nid("kalabagan"),
        addedByUserId: sadiaId,
        name: "Kalabagan Fresh Kacha Bazar",
        category: "grocery",
        address: "Kalabagan 1st Lane Entrance",
        openHours: "6:00 AM – 9:30 PM",
        phoneHint: "Morning fresh fish & greens",
        description: "Clean neighborhood morning market for deshi vegetables, Hilsha/Rui fish, and organic eggs.",
        lat: 23.7492,
        lng: 90.3815,
        ratingTenths: 45,
        reviewsCount: 28,
      },
      {
        neighborhoodId: nid("lalmatia"),
        addedByUserId: nusratId,
        name: "Shilpi Ladies & Gents Tailors",
        category: "tailor_laundry",
        address: "Lalmatia Block D, Road 2",
        openHours: "10:00 AM – 9:00 PM (Fri off)",
        phoneHint: "Express 48h stitching",
        description: "Trusted neighborhood master tailor for salwar kameez, Jamdani blouses, and quick trouser alterations.",
        lat: 23.7568,
        lng: 90.3702,
        ratingTenths: 49,
        reviewsCount: 19,
      },
      {
        neighborhoodId: nid("mohammadpur"),
        addedByUserId: nusratId,
        name: "Town Hall Quick Laptop & Phone Care",
        category: "repair_tech",
        address: "Mohammadpur Town Hall Arcade, Shop 12",
        openHours: "11:00 AM – 9:00 PM",
        phoneHint: "Same-day screen & battery",
        description: "Honest diagnostics for MacBooks, Windows laptops, and Android batteries while you wait.",
        lat: 23.7649,
        lng: 90.3602,
        ratingTenths: 46,
        reviewsCount: 23,
      },
      {
        neighborhoodId: nid("mirpur-10"),
        addedByUserId: rafiqId,
        name: "Mirpur 10 Science Study Hub",
        category: "tuition",
        address: "Block C, Road 4, near Metro Pillar 252",
        openHours: "3:00 PM – 9:00 PM",
        phoneHint: "SSC & HSC small batches",
        description: "Quiet neighborhood study room and verified university tutors for Math, Physics, and ICT.",
        lat: 23.8076,
        lng: 90.3694,
        ratingTenths: 47,
        reviewsCount: 15,
      },
      {
        neighborhoodId: nid("banani"),
        addedByUserId: farhanaId,
        name: "Banani Road 11 Corner Bakery & Coffee",
        category: "tea_snacks",
        address: "Road 11, Block F, Banani",
        openHours: "8:00 AM – 11:00 PM",
        phoneHint: "Wi-Fi & safe daytime meetup",
        description: "Fresh patties, filter coffee, and convenient seating right off Road 11.",
        lat: 23.7941,
        lng: 90.4073,
        ratingTenths: 48,
        reviewsCount: 41,
      },
      {
        neighborhoodId: nid("uttara-7"),
        addedByUserId: mahmudId,
        name: "Sector 7 Care Pharmacy & Diagnostics",
        category: "pharmacy",
        address: "Road 18, Sector 7, Uttara",
        openHours: "7:00 AM – 12:00 AM",
        phoneHint: "Home delivery in Sector 7 & 11",
        description: "Neighborhood pharmacy with fast local delivery and prescription refills.",
        lat: 23.8702,
        lng: 90.3991,
        ratingTenths: 46,
        reviewsCount: 21,
      },
    ]);
  }

  // Record completion only after all seed steps succeed
  await db.insert(seedMeta).values({ key: SEED_VERSION_KEY }).onDuplicateKeyUpdate({
    set: { completedAt: new Date() },
  });
}

import {
  boolean,
  double,
  int,
  index,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

/**
 * Core starter user table preserved for template compatibility.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Seed tracking table to keep initial Bangladesh data idempotent across restarts.
 */
export const seedMeta = mysqlTable("seed_meta", {
  key: varchar("key", { length: 64 }).primaryKey(),
  completedAt: timestamp("completedAt").defaultNow().notNull(),
});

/**
 * Verified Bangladesh neighborhoods with coordinates for Haversine distance & 2-nearby rules.
 */
export const neighborhoods = mysqlTable("neighborhoods", {
  id: int("id").autoincrement().primaryKey(),
  slug: varchar("slug", { length: 64 }).notNull().unique(),
  nameEn: varchar("nameEn", { length: 120 }).notNull(),
  nameBn: varchar("nameBn", { length: 120 }).notNull(),
  city: varchar("city", { length: 80 }).notNull(),
  zone: varchar("zone", { length: 80 }).notNull(),
  lat: double("lat").notNull(),
  lng: double("lng").notNull(),
  landmark: varchar("landmark", { length: 160 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Neighborhood = typeof neighborhoods.$inferSelect;

/**
 * Phone-number-only, once-per-device Elaka accounts.
 * Both `phone` and `deviceId` are UNIQUE so each device binds to one phone number only.
 */
export const elakaUsers = mysqlTable("elaka_users", {
  id: int("id").autoincrement().primaryKey(),
  publicUserId: varchar("publicUserId", { length: 10 }).notNull().unique(),
  phone: varchar("phone", { length: 24 }).notNull().unique(),
  deviceId: varchar("deviceId", { length: 128 }).notNull().unique(),
  displayName: varchar("displayName", { length: 80 }).notNull(),
  avatarColor: varchar("avatarColor", { length: 16 })
    .default("#2C99D6")
    .notNull(),
  trustScoreTenths: int("trustScoreTenths").default(365).notNull(),
  primaryNeighborhoodId: int("primaryNeighborhoodId").notNull(),
  secondaryNeighborhoodId: int("secondaryNeighborhoodId"),
  activeScope: mysqlEnum("activeScope", ["primary", "secondary", "both"])
    .default("both")
    .notNull(),
  firstBadgeUnlocked: boolean("firstBadgeUnlocked").default(false).notNull(),
  isSeedAccount: boolean("isSeedAccount").default(false).notNull(),
  verifiedAt: timestamp("verifiedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ElakaUser = typeof elakaUsers.$inferSelect;

/** User-to-user safety blocks. A pair is unique in the blocker direction. */
export const userBlocks = mysqlTable(
  "user_blocks",
  {
    id: int("id").autoincrement().primaryKey(),
    blockerId: int("blockerId").notNull(),
    blockedId: int("blockedId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    uniqueIndex("uniq_user_block_pair").on(table.blockerId, table.blockedId),
    index("idx_user_blocks_blocker").on(table.blockerId),
    index("idx_user_blocks_blocked").on(table.blockedId),
  ],
);

export type UserBlock = typeof userBlocks.$inferSelect;

/** User-submitted moderation reports awaiting operational review. */
export const userReports = mysqlTable(
  "user_reports",
  {
    id: int("id").autoincrement().primaryKey(),
    reporterId: int("reporterId").notNull(),
    targetType: mysqlEnum("targetType", [
      "user",
      "listing",
      "post",
      "chat",
    ]).notNull(),
    targetId: int("targetId").notNull(),
    reason: varchar("reason", { length: 80 }).notNull(),
    details: text("details"),
    status: mysqlEnum("status", ["open", "reviewing", "resolved", "dismissed"])
      .default("open")
      .notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    index("idx_user_reports_reporter_created").on(
      table.reporterId,
      table.createdAt,
    ),
    index("idx_user_reports_target").on(table.targetType, table.targetId),
    index("idx_user_reports_status_created").on(table.status, table.createdAt),
  ],
);

export type UserReport = typeof userReports.$inferSelect;

/** Append-only record of every admin moderation decision. */
export const moderationAuditLogs = mysqlTable(
  "moderation_audit_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    /** Deterministic operation key makes retries safe and prevents duplicate decisions. */
    idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull().unique(),
    adminUserId: int("adminUserId").notNull(),
    reportId: int("reportId").notNull(),
    targetType: mysqlEnum("targetType", ["user", "listing", "post", "chat"]).notNull(),
    targetId: int("targetId").notNull(),
    action: mysqlEnum("action", [
      "report_status_changed",
      "report_status_idempotent",
    ]).notNull(),
    fromStatus: mysqlEnum("fromStatus", ["open", "reviewing", "resolved", "dismissed"]),
    toStatus: mysqlEnum("toStatus", ["open", "reviewing", "resolved", "dismissed"]).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    index("idx_moderation_audit_report_created").on(table.reportId, table.createdAt),
    index("idx_moderation_audit_target_created").on(
      table.targetType,
      table.targetId,
      table.createdAt,
    ),
  ],
);

export type ModerationAuditLog = typeof moderationAuditLogs.$inferSelect;

/** Private direct-chat requests addressed by stable public user ID. */
export const chatRequests = mysqlTable(
  "chat_requests",
  {
    id: int("id").autoincrement().primaryKey(),
    requesterId: int("requesterId").notNull(),
    recipientId: int("recipientId").notNull(),
    status: mysqlEnum("status", ["pending", "accepted", "declined"])
      .default("pending")
      .notNull(),
    initialMessage: text("initialMessage"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (table) => [
    uniqueIndex("uniq_chat_request_pair_status").on(
      table.requesterId,
      table.recipientId,
      table.status,
    ),
    index("idx_chat_requests_recipient_status").on(
      table.recipientId,
      table.status,
    ),
    index("idx_chat_requests_requester_status").on(
      table.requesterId,
      table.status,
    ),
  ],
);

export type ChatRequest = typeof chatRequests.$inferSelect;

/**
 * Short-lived 6-digit phone OTP verification challenges.
 */
export const phoneOtps = mysqlTable(
  "phone_otps",
  {
    id: int("id").autoincrement().primaryKey(),
    phone: varchar("phone", { length: 24 }).notNull(),
    deviceId: varchar("deviceId", { length: 128 }).notNull(),
    // SHA-256 hex digests are 64 characters. Existing pending rows may still
    // contain a 6-digit plaintext code during the rollout and are handled by
    // the verifier as a legacy format.
    code: varchar("code", { length: 64 }).notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    consumedAt: timestamp("consumedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    index("idx_phone_otps_phone_device_expires").on(
      table.phone,
      table.deviceId,
      table.expiresAt,
    ),
  ],
);

/**
 * Durable device sessions so verified users stay signed in once per device.
 */
export const elakaSessions = mysqlTable("elaka_sessions", {
  id: int("id").autoincrement().primaryKey(),
  /** @deprecated Legacy plaintext token retained only during migration. */
  token: varchar("token", { length: 128 }),
  tokenHash: varchar("tokenHash", { length: 64 }),
  userId: int("userId").notNull(),
  deviceId: varchar("deviceId", { length: 128 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => [uniqueIndex("elaka_sessions_token_hash_unique").on(table.tokenHash)]);

/**
 * Hyper-local marketplace listings in BDT.
 */
export const listings = mysqlTable("listings", {
  id: int("id").autoincrement().primaryKey(),
  sellerId: int("sellerId").notNull(),
  neighborhoodId: int("neighborhoodId").notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  description: text("description").notNull(),
  category: varchar("category", { length: 40 }).notNull(),
  priceBdt: int("priceBdt").default(0).notNull(),
  isFree: boolean("isFree").default(false).notNull(),
  isNegotiable: boolean("isNegotiable").default(true).notNull(),
  condition: varchar("condition", { length: 32 }).default("good").notNull(),
  status: mysqlEnum("status", ["available", "reserved", "sold"])
    .default("available")
    .notNull(),
  imageUrl: varchar("imageUrl", { length: 512 }),
  meetupLandmark: varchar("meetupLandmark", { length: 160 }).notNull(),
  viewsCount: int("viewsCount").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Listing = typeof listings.$inferSelect;

/**
 * Saved/hearted listings per Elaka user.
 */
export const listingFavorites = mysqlTable(
  "listing_favorites",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    listingId: int("listingId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uniq_user_listing_fav").on(table.userId, table.listingId),
  ],
);

/**
 * Neighborhood community stories, questions, alerts, and local discussions.
 */
export const communityPosts = mysqlTable("community_posts", {
  id: int("id").autoincrement().primaryKey(),
  authorId: int("authorId").notNull(),
  neighborhoodId: int("neighborhoodId").notNull(),
  topic: varchar("topic", { length: 40 }).notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  body: text("body").notNull(),
  imageUrl: varchar("imageUrl", { length: 512 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const communityLikes = mysqlTable(
  "community_likes",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    postId: int("postId").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uniq_user_post_like").on(table.userId, table.postId),
  ],
);

export const communityComments = mysqlTable("community_comments", {
  id: int("id").autoincrement().primaryKey(),
  postId: int("postId").notNull(),
  authorId: int("authorId").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/**
 * Nearby local places & neighborhood businesses shown on the Nearby Map & Directory.
 */
export const localPlaces = mysqlTable("local_places", {
  id: int("id").autoincrement().primaryKey(),
  neighborhoodId: int("neighborhoodId").notNull(),
  addedByUserId: int("addedByUserId").notNull(),
  name: varchar("name", { length: 140 }).notNull(),
  category: varchar("category", { length: 40 }).notNull(),
  address: varchar("address", { length: 200 }).notNull(),
  openHours: varchar("openHours", { length: 80 }).notNull(),
  phoneHint: varchar("phoneHint", { length: 40 }),
  description: text("description").notNull(),
  lat: double("lat").notNull(),
  lng: double("lng").notNull(),
  ratingTenths: int("ratingTenths").default(46).notNull(),
  reviewsCount: int("reviewsCount").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/**
 * Contextual chat threads anchored to a specific marketplace listing.
 */
export const chatThreads = mysqlTable(
  "chat_threads",
  {
    id: int("id").autoincrement().primaryKey(),
    listingId: int("listingId"),
    requestId: int("requestId"),
    buyerId: int("buyerId").notNull(),
    sellerId: int("sellerId").notNull(),
    lastMessageText: varchar("lastMessageText", { length: 255 })
      .default("")
      .notNull(),
    lastMessageAt: timestamp("lastMessageAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uniq_listing_buyer_thread").on(table.listingId, table.buyerId),
    uniqueIndex("uniq_direct_request_thread").on(table.requestId),
    index("idx_chat_threads_buyer_seller").on(table.buyerId, table.sellerId),
  ],
);

export const chatMessages = mysqlTable(
  "chat_messages",
  {
    id: int("id").autoincrement().primaryKey(),
    threadId: int("threadId").notNull(),
    senderId: int("senderId").notNull(),
    body: text("body").notNull(),
    imageUrl: varchar("imageUrl", { length: 512 }),
    isRead: boolean("isRead").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (table) => [
    index("idx_chat_messages_thread_created").on(
      table.threadId,
      table.createdAt,
    ),
  ],
);

CREATE TABLE `chat_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`threadId` int NOT NULL,
	`senderId` int NOT NULL,
	`body` text NOT NULL,
	`isRead` boolean NOT NULL DEFAULT false,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `chat_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `chat_threads` (
	`id` int AUTO_INCREMENT NOT NULL,
	`listingId` int NOT NULL,
	`buyerId` int NOT NULL,
	`sellerId` int NOT NULL,
	`lastMessageText` varchar(255) NOT NULL DEFAULT '',
	`lastMessageAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `chat_threads_id` PRIMARY KEY(`id`),
	CONSTRAINT `uniq_listing_buyer_thread` UNIQUE(`listingId`,`buyerId`)
);
--> statement-breakpoint
CREATE TABLE `community_comments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`postId` int NOT NULL,
	`authorId` int NOT NULL,
	`body` text NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `community_comments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `community_likes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`postId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `community_likes_id` PRIMARY KEY(`id`),
	CONSTRAINT `uniq_user_post_like` UNIQUE(`userId`,`postId`)
);
--> statement-breakpoint
CREATE TABLE `community_posts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`authorId` int NOT NULL,
	`neighborhoodId` int NOT NULL,
	`topic` varchar(40) NOT NULL,
	`title` varchar(160) NOT NULL,
	`body` text NOT NULL,
	`imageUrl` varchar(512),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `community_posts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `elaka_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`token` varchar(128) NOT NULL,
	`userId` int NOT NULL,
	`deviceId` varchar(128) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `elaka_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `elaka_sessions_token_unique` UNIQUE(`token`)
);
--> statement-breakpoint
CREATE TABLE `elaka_users` (
	`id` int AUTO_INCREMENT NOT NULL,
	`phone` varchar(24) NOT NULL,
	`deviceId` varchar(128) NOT NULL,
	`displayName` varchar(80) NOT NULL,
	`avatarColor` varchar(16) NOT NULL DEFAULT '#2C99D6',
	`trustScoreTenths` int NOT NULL DEFAULT 365,
	`primaryNeighborhoodId` int NOT NULL,
	`secondaryNeighborhoodId` int,
	`activeScope` enum('primary','secondary','both') NOT NULL DEFAULT 'both',
	`firstBadgeUnlocked` boolean NOT NULL DEFAULT false,
	`isSeedAccount` boolean NOT NULL DEFAULT false,
	`verifiedAt` timestamp NOT NULL DEFAULT (now()),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `elaka_users_id` PRIMARY KEY(`id`),
	CONSTRAINT `elaka_users_phone_unique` UNIQUE(`phone`),
	CONSTRAINT `elaka_users_deviceId_unique` UNIQUE(`deviceId`)
);
--> statement-breakpoint
CREATE TABLE `listing_favorites` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`listingId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `listing_favorites_id` PRIMARY KEY(`id`),
	CONSTRAINT `uniq_user_listing_fav` UNIQUE(`userId`,`listingId`)
);
--> statement-breakpoint
CREATE TABLE `listings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`sellerId` int NOT NULL,
	`neighborhoodId` int NOT NULL,
	`title` varchar(160) NOT NULL,
	`description` text NOT NULL,
	`category` varchar(40) NOT NULL,
	`priceBdt` int NOT NULL DEFAULT 0,
	`isFree` boolean NOT NULL DEFAULT false,
	`isNegotiable` boolean NOT NULL DEFAULT true,
	`condition` varchar(32) NOT NULL DEFAULT 'good',
	`status` enum('available','reserved','sold') NOT NULL DEFAULT 'available',
	`imageUrl` varchar(512),
	`meetupLandmark` varchar(160) NOT NULL,
	`viewsCount` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `listings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `local_places` (
	`id` int AUTO_INCREMENT NOT NULL,
	`neighborhoodId` int NOT NULL,
	`addedByUserId` int NOT NULL,
	`name` varchar(140) NOT NULL,
	`category` varchar(40) NOT NULL,
	`address` varchar(200) NOT NULL,
	`openHours` varchar(80) NOT NULL,
	`phoneHint` varchar(40),
	`description` text NOT NULL,
	`lat` double NOT NULL,
	`lng` double NOT NULL,
	`ratingTenths` int NOT NULL DEFAULT 46,
	`reviewsCount` int NOT NULL DEFAULT 1,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `local_places_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `neighborhoods` (
	`id` int AUTO_INCREMENT NOT NULL,
	`slug` varchar(64) NOT NULL,
	`nameEn` varchar(120) NOT NULL,
	`nameBn` varchar(120) NOT NULL,
	`city` varchar(80) NOT NULL,
	`zone` varchar(80) NOT NULL,
	`lat` double NOT NULL,
	`lng` double NOT NULL,
	`landmark` varchar(160) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `neighborhoods_id` PRIMARY KEY(`id`),
	CONSTRAINT `neighborhoods_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `phone_otps` (
	`id` int AUTO_INCREMENT NOT NULL,
	`phone` varchar(24) NOT NULL,
	`deviceId` varchar(128) NOT NULL,
	`code` varchar(10) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`consumedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `phone_otps_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `seed_meta` (
	`key` varchar(64) NOT NULL,
	`completedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `seed_meta_key` PRIMARY KEY(`key`)
);

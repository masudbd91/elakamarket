CREATE TABLE `user_blocks` (
  `id` int AUTO_INCREMENT NOT NULL,
  `blockerId` int NOT NULL,
  `blockedId` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE now(),
  CONSTRAINT `user_blocks_id` PRIMARY KEY(`id`),
  CONSTRAINT `uniq_user_block_pair` UNIQUE(`blockerId`,`blockedId`)
);
--> statement-breakpoint
CREATE INDEX `idx_user_blocks_blocker` ON `user_blocks` (`blockerId`);
--> statement-breakpoint
CREATE INDEX `idx_user_blocks_blocked` ON `user_blocks` (`blockedId`);
--> statement-breakpoint
CREATE TABLE `user_reports` (
  `id` int AUTO_INCREMENT NOT NULL,
  `reporterId` int NOT NULL,
  `targetType` enum('user','listing','post','chat') NOT NULL,
  `targetId` int NOT NULL,
  `reason` varchar(80) NOT NULL,
  `details` text,
  `status` enum('open','reviewing','resolved','dismissed') NOT NULL DEFAULT 'open',
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE now(),
  CONSTRAINT `user_reports_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_user_reports_reporter_created` ON `user_reports` (`reporterId`,`createdAt`);
--> statement-breakpoint
CREATE INDEX `idx_user_reports_target` ON `user_reports` (`targetType`,`targetId`);
--> statement-breakpoint
CREATE INDEX `idx_user_reports_status_created` ON `user_reports` (`status`,`createdAt`);

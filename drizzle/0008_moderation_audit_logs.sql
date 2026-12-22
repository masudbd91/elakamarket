CREATE TABLE `moderation_audit_logs` (
  `id` int AUTO_INCREMENT NOT NULL,
  `idempotencyKey` varchar(160) NOT NULL,
  `adminUserId` int NOT NULL,
  `reportId` int NOT NULL,
  `targetType` enum('user','listing','post','chat') NOT NULL,
  `targetId` int NOT NULL,
  `action` enum('report_status_changed','report_status_idempotent') NOT NULL,
  `fromStatus` enum('open','reviewing','resolved','dismissed'),
  `toStatus` enum('open','reviewing','resolved','dismissed') NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `moderation_audit_logs_id` PRIMARY KEY(`id`),
  CONSTRAINT `moderation_audit_logs_idempotencyKey_unique` UNIQUE(`idempotencyKey`)
);
--> statement-breakpoint
CREATE INDEX `idx_moderation_audit_report_created` ON `moderation_audit_logs` (`reportId`,`createdAt`);
--> statement-breakpoint
CREATE INDEX `idx_moderation_audit_target_created` ON `moderation_audit_logs` (`targetType`,`targetId`,`createdAt`);

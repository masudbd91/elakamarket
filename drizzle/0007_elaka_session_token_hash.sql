ALTER TABLE `elaka_sessions` MODIFY COLUMN `token` varchar(128) NULL;
--> statement-breakpoint
ALTER TABLE `elaka_sessions` ADD COLUMN `tokenHash` varchar(64) NULL AFTER `token`;
--> statement-breakpoint
ALTER TABLE `elaka_sessions` ADD CONSTRAINT `elaka_sessions_token_hash_unique` UNIQUE(`tokenHash`);

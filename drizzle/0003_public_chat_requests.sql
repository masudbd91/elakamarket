ALTER TABLE `elaka_users` ADD `publicUserId` varchar(10);
UPDATE `elaka_users` SET `publicUserId` = CONCAT('ELK-', LPAD(`id`, 6, '0')) WHERE `publicUserId` IS NULL;
ALTER TABLE `elaka_users` MODIFY `publicUserId` varchar(10) NOT NULL;
ALTER TABLE `elaka_users` ADD UNIQUE INDEX `elaka_users_publicUserId_unique` (`publicUserId`);

CREATE TABLE `chat_requests` (
  `id` int AUTO_INCREMENT NOT NULL,
  `requesterId` int NOT NULL,
  `recipientId` int NOT NULL,
  `status` enum('pending','accepted','declined') NOT NULL DEFAULT 'pending',
  `initialMessage` text,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `chat_requests_id` PRIMARY KEY(`id`),
  CONSTRAINT `uniq_chat_request_pair_status` UNIQUE(`requesterId`,`recipientId`,`status`)
);

ALTER TABLE `chat_threads` MODIFY `listingId` int;
ALTER TABLE `chat_threads` ADD `requestId` int;
ALTER TABLE `chat_threads` ADD UNIQUE INDEX `uniq_direct_request_thread` (`requestId`);

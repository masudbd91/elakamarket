CREATE INDEX `idx_chat_requests_recipient_status` ON `chat_requests` (`recipientId`,`status`);
--> statement-breakpoint
CREATE INDEX `idx_chat_requests_requester_status` ON `chat_requests` (`requesterId`,`status`);
--> statement-breakpoint
CREATE INDEX `idx_chat_threads_buyer_seller` ON `chat_threads` (`buyerId`,`sellerId`);
--> statement-breakpoint
CREATE INDEX `idx_chat_messages_thread_created` ON `chat_messages` (`threadId`,`createdAt`);
--> statement-breakpoint
CREATE INDEX `idx_phone_otps_phone_device_expires` ON `phone_otps` (`phone`,`deviceId`,`expiresAt`);

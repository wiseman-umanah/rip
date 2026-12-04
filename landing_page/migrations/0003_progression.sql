CREATE TABLE `notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`grave_id` text,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`read_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `notifications_kind_values` CHECK (`kind` IN ('banshee', 'candle', 'merged', 'risen', 'perk', 'streak'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notifications_user_dedupe_unique` ON `notifications` (`user_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `notifications_user_created` ON `notifications` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `perks_earned` (
	`user_id` integer NOT NULL,
	`perk_id` text NOT NULL,
	`earned_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `perks_earned_perk_values` CHECK (`perk_id` IN ('first-candle', 'grave-digger', 'first-light', 'banshee-hushed', 'midnight-shift', 'spirit-guide'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `perks_earned_user_perk_unique` ON `perks_earned` (`user_id`,`perk_id`);--> statement-breakpoint
CREATE TABLE `xp_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`source` text NOT NULL,
	`grave_id` text NOT NULL,
	`quest_id` integer,
	`tier` text,
	`amount` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `xp_events_kind_values` CHECK (`kind` IN ('quest', 'rising_fork', 'rising_merged', 'rising_upgrade')),
	CONSTRAINT `xp_events_amount_positive` CHECK (`amount` > 0),
	CONSTRAINT `xp_events_tier_values` CHECK (`tier` IS NULL OR `tier` IN ('whisper', 'restless', 'poltergeist', 'banshee'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `xp_events_user_source_unique` ON `xp_events` (`user_id`,`source`);--> statement-breakpoint
CREATE INDEX `xp_events_user_created` ON `xp_events` (`user_id`,`created_at`);
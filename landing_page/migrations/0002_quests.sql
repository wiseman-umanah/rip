CREATE TABLE `claim_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`claim_id` integer NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	FOREIGN KEY (`claim_id`) REFERENCES `claims`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `claim_events_kind_values` CHECK (`kind` IN ('command', 'pass', 'fail', 'info'))
);
--> statement-breakpoint
CREATE INDEX `claim_events_claim_at` ON `claim_events` (`claim_id`,`at`);--> statement-breakpoint
CREATE TABLE `claims` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`quest_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`status` text NOT NULL,
	`fork_owner` text,
	`fork_name` text,
	`claimed_at` integer NOT NULL,
	`last_check_at` integer,
	`verified_at` integer,
	`verified_sha` text,
	`due` integer DEFAULT false NOT NULL,
	`pr_number` integer,
	`pr_url` text,
	`pr_state` text,
	FOREIGN KEY (`quest_id`) REFERENCES `quests`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `claims_status_values` CHECK (`status` IN ('in_progress', 'verified', 'abandoned')),
	CONSTRAINT `claims_pr_state_values` CHECK (`pr_state` IS NULL OR `pr_state` IN ('open', 'closed', 'merged'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `claims_quest_user_unique` ON `claims` (`quest_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `claims_user_status` ON `claims` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `claims_due` ON `claims` (`due`,`last_check_at`);--> statement-breakpoint
CREATE TABLE `installation_links` (
	`installation_id` integer PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`account_login` text NOT NULL,
	`linked_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `quest_generations` (
	`grave_id` text PRIMARY KEY NOT NULL,
	`generated_at` integer NOT NULL,
	FOREIGN KEY (`grave_id`) REFERENCES `graves`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `quests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`grave_id` text NOT NULL,
	`type` text NOT NULL,
	`identity` text NOT NULL,
	`params` text NOT NULL,
	`xp` integer DEFAULT 24 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`grave_id`) REFERENCES `graves`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `quests_type_values` CHECK (`type` IN ('ci_green', 'dependency_bump', 'vulnerability_fix', 'issue_triage'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quests_grave_identity_unique` ON `quests` (`grave_id`,`identity`);--> statement-breakpoint
CREATE INDEX `quests_grave` ON `quests` (`grave_id`);--> statement-breakpoint
CREATE TABLE `risings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`grave_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`pr_number` integer,
	`pr_url` text,
	`tier_at_rising` text NOT NULL,
	`risen_at` integer NOT NULL,
	FOREIGN KEY (`grave_id`) REFERENCES `graves`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT `risings_kind_values` CHECK (`kind` IN ('merged', 'fork'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `risings_grave_user_unique` ON `risings` (`grave_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `risings_grave` ON `risings` (`grave_id`);--> statement-breakpoint
CREATE TABLE `webhook_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`received_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `webhook_deliveries_received_at` ON `webhook_deliveries` (`received_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `last_check_at` integer;
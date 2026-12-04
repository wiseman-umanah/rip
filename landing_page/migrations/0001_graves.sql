CREATE TABLE `discovery_cycle` (
	`id` integer PRIMARY KEY DEFAULT 1 NOT NULL,
	`started_at` integer NOT NULL,
	CONSTRAINT `discovery_cycle_singleton` CHECK (`id` = 1)
);
--> statement-breakpoint
CREATE TABLE `graves` (
	`id` text PRIMARY KEY NOT NULL,
	`github_repo_id` integer NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`language` text NOT NULL,
	`description` text,
	`license` text,
	`default_branch` text NOT NULL,
	`stars` integer NOT NULL,
	`created_year` integer NOT NULL,
	`pushed_at` integer NOT NULL,
	`open_issues_count` integer NOT NULL,
	`status` text NOT NULL,
	`signals` text,
	`score` integer,
	`cause_of_death` text,
	`buried_by_user_id` integer,
	`buried_at` integer,
	`last_activity_at` integer NOT NULL,
	`discovered_at` integer NOT NULL,
	`scanned_at` integer,
	`next_scan_at` integer,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`buried_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT `graves_status_values` CHECK (`status` IN ('pending', 'active', 'revived', 'removed')),
	CONSTRAINT `graves_score_range` CHECK (`score` IS NULL OR (`score` >= 0 AND `score` <= 100))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `graves_github_repo_id_unique` ON `graves` (`github_repo_id`);--> statement-breakpoint
CREATE INDEX `graves_active_order` ON `graves` (`status`,"score" DESC,"stars" DESC,"id" ASC);--> statement-breakpoint
CREATE TABLE `scan_slices` (
	`id` text PRIMARY KEY NOT NULL,
	`query` text NOT NULL,
	`page` integer DEFAULT 1 NOT NULL,
	`state` text DEFAULT 'todo' NOT NULL,
	`last_run_at` integer,
	CONSTRAINT `scan_slices_state_values` CHECK (`state` IN ('todo', 'running', 'done'))
);
--> statement-breakpoint
CREATE INDEX `scan_slices_state` ON `scan_slices` (`state`,`id`);
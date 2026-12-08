CREATE TABLE `capture_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`url` text NOT NULL,
	`state` text NOT NULL,
	`analysis_id` integer,
	`fail_reason` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`claimed_at` integer,
	`expires_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);

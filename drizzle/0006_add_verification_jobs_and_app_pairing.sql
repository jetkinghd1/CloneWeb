CREATE TABLE `verification_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`analysis_id` integer NOT NULL,
	`state` text NOT NULL,
	`report_id` integer,
	`fail_reason` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`claimed_at` integer,
	`expires_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `app_pairing` (
	`id` integer PRIMARY KEY NOT NULL,
	`secret_hash` text NOT NULL,
	`updated_at` integer NOT NULL
);

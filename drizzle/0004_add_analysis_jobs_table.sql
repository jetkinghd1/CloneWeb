CREATE TABLE `analysis_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` text NOT NULL,
	`url` text NOT NULL,
	`status` text NOT NULL,
	`stage` text NOT NULL,
	`error_message` text DEFAULT '' NOT NULL,
	`analysis_id` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `analysis_jobs_run_id_unique` ON `analysis_jobs` (`run_id`);

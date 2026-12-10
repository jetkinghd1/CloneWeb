ALTER TABLE `analysis_jobs` ADD `attempt_id` text;--> statement-breakpoint
ALTER TABLE `analysis_jobs` ADD `lease_expires_at` integer;--> statement-breakpoint
ALTER TABLE `analysis_jobs` ADD `version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `verification_jobs` ADD `attempt_id` text;--> statement-breakpoint
ALTER TABLE `verification_jobs` ADD `lease_expires_at` integer;--> statement-breakpoint
ALTER TABLE `verification_jobs` ADD `version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `verification_jobs` ADD `attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `capture_jobs` ADD `attempt_id` text;--> statement-breakpoint
ALTER TABLE `capture_jobs` ADD `lease_expires_at` integer;--> statement-breakpoint
ALTER TABLE `capture_jobs` ADD `version` integer DEFAULT 0 NOT NULL;

CREATE TABLE `capture_vault` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`url` text NOT NULL,
	`payload_json` text NOT NULL,
	`captured_currency` text DEFAULT '' NOT NULL,
	`companion_version` text DEFAULT '' NOT NULL,
	`captured_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `capture_vault_url_unique` ON `capture_vault` (`url`);

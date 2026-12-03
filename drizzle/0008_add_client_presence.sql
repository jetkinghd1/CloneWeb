CREATE TABLE `client_presence` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`machine_label` text NOT NULL,
	`app_build_id` text DEFAULT '' NOT NULL,
	`companion_version` text DEFAULT '' NOT NULL,
	`bridge_reachable` integer DEFAULT 0 NOT NULL,
	`bridge_build_id` text DEFAULT '' NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `client_presence_machine_unique` ON `client_presence` (`machine_label`);

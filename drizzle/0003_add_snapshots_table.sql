CREATE TABLE `snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`analysis_id` integer NOT NULL,
	`label` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` integer NOT NULL
);

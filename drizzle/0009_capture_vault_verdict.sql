-- Build 43 amendment (Carbon Q5): the CLONEABILITY verdict is
-- evaluated ONCE on the vault snapshot at [Sync] (canonical-5
-- trigger contract) and stored on the capture; drafts inherit
-- it. verdict_contract stamps the trigger-contract version —
-- a stored verdict is recomputed only when the contract
-- version bumps, never overwritten by a re-sync.
ALTER TABLE `capture_vault` ADD COLUMN `cloneability_verdict` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `capture_vault` ADD COLUMN `cloneability_triggers` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE `capture_vault` ADD COLUMN `verdict_contract` text DEFAULT '' NOT NULL;

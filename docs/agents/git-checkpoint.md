# Git Checkpoint — mechanics

Moved verbatim from `AGENTS.md` §6 during the 2026-11-28 slimming. `AGENTS.md` §6 keeps only the 3 shortcut commands + the workflow rule.

Mechanics (`scripts/checkpoint.mjs`, zero dependencies): `save` stages everything, commits as `checkpoint: <name>` when there are changes, and always lands an annotated tag `checkpoint-YYYYMMDD-HHMM-<slug>` on HEAD (a same-minute repeat gets a numeric suffix). `restore` is safe by default — it creates/switches to a `restore/<tag>` branch from the tag and never destroys current work; only an explicit `--hard` resets the current branch to the tag. The live database (`app.db`) and stored media (`blobs/`) are runtime state and are gitignored — checkpoints version the code and the data definitions (schema + migrations), not the data itself.

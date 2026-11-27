DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  page_title TEXT NOT NULL,
  source TEXT NOT NULL,
  form_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

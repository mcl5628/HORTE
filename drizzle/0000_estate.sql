CREATE TABLE estate_state (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, last_write_id TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
--> statement-breakpoint
CREATE TABLE estate_records (collection TEXT NOT NULL, record_id TEXT NOT NULL, data_json TEXT NOT NULL, PRIMARY KEY(collection, record_id));
--> statement-breakpoint
CREATE TABLE audit_log (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, action_type TEXT NOT NULL, payload_json TEXT NOT NULL, before_json TEXT NOT NULL, after_json TEXT NOT NULL, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX audit_log_created ON audit_log(created_at);
--> statement-breakpoint
CREATE TABLE attachments (id TEXT PRIMARY KEY, object_key TEXT NOT NULL UNIQUE, filename TEXT NOT NULL, content_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, uploaded_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);


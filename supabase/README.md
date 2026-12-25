# Melora Movies — Supabase Cloud Sync

Melora Movies supports optional cross-device sync for **Continue Watching**, **Watch History**, **My List** (with removal tombstones), and **Playback Preferences** across Android Mobile, Android TV, and Desktop. Local-only use requires no account.

## Migrations
1. Open your Supabase Dashboard → **SQL Editor**.
2. Run [`migrations/001_user_sync.sql`](./migrations/001_user_sync.sql) for per-user RLS-protected sync (`melora_user_state`), short-lived TV pairing (`melora_pair_codes`), and self-service account deletion (`delete_my_melora_account()`).
3. Run [`migrations/002_usage_telemetry.sql`](./migrations/002_usage_telemetry.sql) for anonymous install & download counts (`melora_app_pings`, `melora_download_events`, `get_melora_usage_summary()`).
4. *(Legacy optional)* [`schema.sql`](./schema.sql) is kept for simple sync-code testing.

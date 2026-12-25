# Melora Movies — Supabase Cloud Sync

Melora Movies syncs **My List**, **Watch History**, **Continue Watching**, and **Preferred Audio** across Android Mobile, Android TV, and Desktop using Supabase PostgREST.

## One-Time Setup
1. Open your Supabase Dashboard → **SQL Editor**.
2. Paste and run [`schema.sql`](./schema.sql).
3. In any Melora Movies app, open **My Melora Movies** (Profile / Settings) → **Cloud sync**, enter or generate a **Sync code** (for example, `MELORA-HOME`), and use the same code on your other devices.

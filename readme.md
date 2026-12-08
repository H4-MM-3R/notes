a simple notepad for copying important links and notes, one markdown page per day.

- Blank markdown pad for each day (autosaves to your browser's localStorage)
- Calendar on the right — pick a date to see that day's clipboard; dots mark days with notes
- `Preview` (or Ctrl/Cmd+E) renders the markdown; `Copy` copies the whole note
- `Copy to agent` copies the last 30 days of notes (newest first, one `## date` block each) to paste into Claude or another assistant

## Sync across devices

Notes are cached in `localStorage` and synced through a Vercel Function (`api/notes.ts`) backed by Redis.
The newest edit per day wins. It syncs on load, after saving, on tab focus and every 30s.

Setup on Vercel:

1. Project → Storage → Marketplace → add **Upstash Redis** and connect it to the project.
2. Project → Settings → Environment Variables → add `NOTES_TOKEN` (a long random secret, e.g. `openssl rand -hex 24`), then redeploy.
3. On each device click **Unlock sync** once and paste the same token.

`npm run dev` serves only the frontend (works offline). Use `npx vercel dev` to run the API locally.

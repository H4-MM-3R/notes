a simple clipboard for copying important links and notes.

- Blank markdown pad for each day (autosaves to your browser's localStorage)
- Calendar on the right — pick a date to see that day's clipboard; dots mark days with notes
- `Preview` (or Ctrl/Cmd+E) renders the markdown; `Copy` copies the whole note

## Develop

```sh
npm install
npm run dev
```

## Deploy (Vercel)

Import the repo in Vercel — it auto-detects Vite (build `npm run build`, output `dist`).
Then add `clippy.hemram.dev` under Project → Settings → Domains and create the DNS record Vercel shows.

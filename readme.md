a simple clipboard for copying important links and notes.

- Blank markdown pad for each day (autosaves to your browser's localStorage)
- Calendar on the right — pick a date to see that day's clipboard; dots mark days with notes
- `Preview` (or Ctrl/Cmd+E) renders the markdown; `Copy` copies the whole note

## Develop

```sh
npm install
npm run dev
```

## Deploy

`npm run build` outputs a static site to `dist/` — host it anywhere.
Pushing to `main` deploys to GitHub Pages via `.github/workflows/deploy.yml`
(enable it once under Settings → Pages → Source: GitHub Actions).

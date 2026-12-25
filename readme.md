# Notes

Notes is a web notepad. It keeps one markdown note for each day and shows them as one timeline. Use it to save links, keywords, and short notes, as often or as rarely as you like.

## Features

- **Timeline.** One page with all your notes, newest first, and the date in the margin. Days without a note are not shown.
- **Edit in place.** Select a note to edit it. Press Escape or select `Done` to stop. The app saves your text in the browser while you type. Select `Continue writing` to add to today's note.
- **Months.** The current month is open. Select the name of a month to open or close it.
- **Period.** Use the menu at the top of the timeline to show one week, one month, the last 30 days, or a range of dates. Weeks start on Monday.
- **Topics.** Write a `#tag` in a line to give that line a topic. Write a `#tag` on a line of its own to give the topic to everything below it, until the next such line, a heading, a line of `---`, or the end of the day. The Topics view lists the text for each tag, with a link to the day.
- **Scratchpad.** Press Ctrl/Cmd+Shift+. or select the sheet icon to open a place for text that has no day yet. It stays until you change it. Select text and `Move to daily note` to put it in a day, or copy it there and keep the original. `Clear scratchpad` can be undone. The scratchpad does not appear in the timeline, topics, search, or exports.
- **Search.** Press Ctrl/Cmd+K. Every word must be in the same paragraph or list item. Use `"quotes"` for a phrase and `#tag` for a tag.
- **Calendar.** Select a date to go to that day. A dot shows a day that has a note.
- **Copy to agent.** In the `⋯` menu. Copies the notes of the last 30 days, newest first. Paste the text into Claude or into another AI assistant.
- **Export.** In the `⋯` menu. Copy or download notes as markdown. Choose the period, tags, days, or search results.
- **Sync.** Also in the `⋯` menu. The app syncs your notes between devices. It uses a token that you set one time on each device. The newest edit of a day wins. If a day was edited in two places, the app keeps the other version so that you can add it to the note or delete it.
- **Offline use.** While the app is open, it works without a network. It syncs again when the network returns.

Press Ctrl/Cmd+Enter outside a note, or select `Write today` in the `⋯` menu, to write in today's note.

A note with a table, a task list, an image, or a footnote opens as plain markdown, because the rich editor cannot keep that formatting.

## Development

- `npm run dev` starts the app. `npm run build` checks the types and builds it.
- `npm test` runs the unit tests.
- `npm run test:e2e` runs the browser tests and prints performance numbers. Run `npx playwright install chromium` one time first. The tests use an in-memory server and never your real notes.

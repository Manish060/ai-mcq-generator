# AI MCQ Generator

Practice papers for SEBI, IFSCA and PFRDA Grade A, written by Claude from uploaded study material. Visitors need no account. The site owner pays for Claude through an API key.

## Try it on your computer

1. Create an API key at https://platform.claude.com and add some credit.
2. Copy `.env.example` to `.env` and paste the key after `ANTHROPIC_API_KEY=`.
3. Run `npm install`, then `npm start`, and open http://localhost:3000.

## Put it online

It needs a host that runs Node 22.9 or later. For Render:

1. Put this folder in a GitHub repository. `.gitignore` keeps `.env`, which holds your key, out of it.
2. In Render, choose New, then Blueprint, and pick the repository. It reads `render.yaml`.
3. Paste your API key when asked for `ANTHROPIC_API_KEY`.

## Control the cost

Anyone with the link spends your credit, so set these in `.env` or in the host's settings:

- `DAILY_USD`: stops creating questions for the day after about this much. Default 3.
- `VISITOR_CALLS`: calls to Claude per visitor per day. Default 60. Ten questions take 2 or 3.
- `ACCESS_CODE`: if set, only people with the code can create questions.
- `MODEL`: default `claude-opus-5-6`. `claude-sonnet-5-6` costs about half as much.

The daily counts clear when the server restarts, so also set a monthly spend limit in the Claude Console. Run one copy of the server, because each copy counts separately.

## Files

- `server.mjs`: serves the page, asks Claude and applies the limits. Study text passes through and is not stored here.
- `engine.js`: exam patterns, instructions to Claude, answer checks and marking. Update `EXAMS` when a notification changes the pattern.
- `ai.js`, `files.js`, `app.js`, `index.html`, `styles.css`, `sample-notes.js`: the page.
- `npm test`: checks everything without using credit.

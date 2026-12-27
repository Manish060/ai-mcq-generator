# AI MCQ Generator

Practice papers for SEBI, IFSCA and PFRDA Grade A, written by AI from uploaded study material. Visitors need no account and pay nothing.

## Try it on your computer

1. Get a free key at https://aistudio.google.com/apikey.
2. Copy `.env.example` to `.env` and paste the key after `GEMINI_API_KEY=`.
3. Run `npm install`, then `npm start`, and open http://localhost:3000.

## Put it online for free

1. In Render, choose New, then Blueprint, and pick this repository. It reads `render.yaml`.
2. Paste your key when asked for `GEMINI_API_KEY`. Never put the key in this repository.

## Limits

- Google's free limits are shared by everyone using the site. They were about 20 requests a day for each bigger model and 500 for each lite one in December 2026. When a model is slow or used up, the server moves to the next one in `GEMINI_MODELS`. Your current limits are at https://aistudio.google.com/rate-limit.
- Google may use text sent to its free service to improve its products. The page tells visitors this.
- `VISITOR_CALLS`: AI requests per visitor per day, default 24. Ten questions take 2 or 3.
- `ACCESS_CODE`: if set, only people with the code can create questions.
- To use Claude instead, which is paid, leave `GEMINI_API_KEY` empty and set `ANTHROPIC_API_KEY`. `DAILY_USD` then caps the daily spend, and `MODEL` picks the model.

## Files

- `server.mjs`: serves the page, asks the AI and applies the limits. Study text passes through and is not stored here.
- `gemini.mjs`: talks to Google's free models.
- `engine.js`: exam patterns, instructions to the AI, answer checks and marking. Update `EXAMS` when a notification changes the pattern.
- `ai.js`, `files.js`, `app.js`, `index.html`, `styles.css`, `sample-notes.js`: the page.
- `npm test`: checks everything without calling any AI.

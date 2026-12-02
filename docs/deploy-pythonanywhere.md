# Deploying Mashura on PythonAnywhere

## Short answer

Mashura can't run on PythonAnywhere as it is built today.

PythonAnywhere hosts **Python** web apps only (Flask, Django, FastAPI). Mashura is a **Next.js (Node.js)** app: its pages, its API (`/api/v1/...`), sign-in and the solver all run on a Node server. PythonAnywhere has Node installed in its consoles, but a web app there can't serve a Node server.

## Why it doesn't work

| What Mashura needs | PythonAnywhere |
|---|---|
| A Node.js server running `next start` | Web apps must be Python. Node runs only in consoles, which can't receive web traffic |
| Server code behind every screen (API routes, sign-in cookies, board sessions, the HiGHS solver) | A static export would drop all of these, so the app wouldn't work |
| Outbound calls to Upstash Redis (storage) and Gemini (when the backend is on) | Free accounts can reach only an allowlist of sites; these may not be on it |
| Board sessions that run for minutes and stream progress | Built for short request–response web pages |

## What you can do instead

### Option A: keep it on Vercel (recommended, free, no card)

Mashura already runs at **mashora-alpha.vercel.app** on Vercel's free Hobby plan.

1. Push to `main` on GitHub. Vercel redeploys automatically.
2. Environment variables (Vercel → Project → Settings → Environment Variables):
   - `AUTH_SECRET`: a long random string
   - Upstash Redis variables (`KV_REST_API_URL`, `KV_REST_API_TOKEN`), added automatically when Redis is connected from Vercel's Storage tab
   - Later, for the AI backend: `GEMINI_API_KEY`, `GEMINI_MODEL`
3. AI backend switch: `.env` in the repo contains `NO_BACKEND=1`.
   - Keep the line: the app runs without Gemini (advisor text is pre-written; the solver and simulation still work).
   - Delete the line and push: the app uses Gemini (the key must be set in Vercel).

### Option B: another free host that runs Node.js

Netlify supports Next.js directly. Check its signup terms, because card rules change.

1. Sign up at netlify.com with GitHub.
2. Add new site → Import from Git → choose `Virtual-CXO`, base directory `web`.
3. Build command `npm run build`. Netlify detects Next.js and sets the rest.
4. Add the same environment variables as in Option A.

### Option C: use PythonAnywhere for something it can host

- A small Python service, for example a future data-import or reporting API, while the main app stays on Vercel.
- **Not** the Mashura app itself. Running it there would mean rewriting the server side in Python, which is weeks of work and not worth it to change hosts.

## Summary

| Host | Runs Mashura? | Free | Card needed |
|---|---|---|---|
| Vercel (current) | Yes | Yes | No |
| Netlify | Yes | Yes | Check at signup |
| Render | Yes | Yes, sleeps when idle | Asked for at signup |
| PythonAnywhere | **No**: Python only | Yes | No |

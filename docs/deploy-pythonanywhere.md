# Deploying the Mashura backend on PythonAnywhere

The backend is now Django (`web/backend/`), so PythonAnywhere can host it. The Next.js frontend stays on Vercel and forwards `/api/*` to the backend through `BACKEND_URL`.

## Steps

1. Open a Bash console on PythonAnywhere and run:
   ```bash
   git clone https://github.com/<you>/Virtual-CXO.git
   cd Virtual-CXO/web/backend
   python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
   ```
2. Create `web/backend/.env` (it is gitignored) with:
   ```
   AUTH_SECRET=<openssl rand -base64 32>
   DATABASE_URL=<Postgres URL, e.g. from Neon>   # optional: without it SQLite is used
   GEMINI_API_KEY=<key>
   GEMINI_MODEL=gemini-3.6-flash
   DJANGO_ALLOWED_HOSTS=<username>.pythonanywhere.com
   ```
3. Run `.venv/bin/python manage.py migrate`.
4. On the Web tab, add a new web app with **Manual configuration** and Python 3.12:
   - Virtualenv: `/home/<username>/Virtual-CXO/web/backend/.venv`
   - Source code: `/home/<username>/Virtual-CXO/web/backend`
   - In the WSGI file, add the backend folder to `sys.path`, set `DJANGO_SETTINGS_MODULE=mashura.settings`, and expose `from mashura.wsgi import application`.
5. Reload the web app, then open `https://<username>.pythonanywhere.com/api/v1/status`. It should return JSON with `"backend": "django"`.
6. In Vercel, set `BACKEND_URL=https://<username>.pythonanywhere.com` and redeploy the frontend.

## Limits to know about

| Topic | Effect |
|---|---|
| Free accounts can reach only allowlisted sites | Gemini (`generativelanguage.googleapis.com`) and the Postgres host must be reachable. If one is blocked, advisor text falls back to the pre-written version, or you can use SQLite. |
| Board sessions run in a background thread and stream progress over server-sent events | PythonAnywhere's web workers are built for short requests, so long live sessions may be cut off or buffered. Render, Railway or Fly (gunicorn, long-running) handle this better. |
| SQLite on PythonAnywhere | Works for a single worker. Use Postgres for anything real. |

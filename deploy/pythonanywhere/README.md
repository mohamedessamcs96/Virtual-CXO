# Running Mashura on PythonAnywhere (trial setup)

This is a temporary home until the AWS server is ready. Nothing here changes the AWS setup in `deploy/`.

PythonAnywhere runs Python web apps only, so the two halves live in different places:

```
Browser ──▶ Vercel (Next.js, already deployed) ──/api/*──▶ PythonAnywhere (Django + HiGHS + NumPy)
                                                            └─ SQLite file in your home directory
```

Docker is not used here, so `deploy.sh` is not needed.

## 1. Get the code and install it

Open a **Bash console** on PythonAnywhere and run:

```bash
git clone https://github.com/mohamedessamcs96/Virtual-CXO.git
cd Virtual-CXO/backend
mkvirtualenv --python=python3.12 mashura
pip install -r requirements.txt
```

The repository is private, so git asks for a username and password. For the password, use a GitHub fine-grained personal access token with read-only access to this repository.

## 2. Settings

```bash
cp ../deploy/pythonanywhere/env.example .env
python -c "import secrets; print(secrets.token_urlsafe(48))"
nano .env
```

In `.env`:

- `AUTH_SECRET`: the value the second command printed. Make a new one here; don't reuse a value you have pasted anywhere else.
- `DJANGO_ALLOWED_HOSTS`: `yourusername.pythonanywhere.com`
- `GEMINI_API_KEY`: your Gemini key.

Save with Ctrl+O, Enter, then Ctrl+X. Then create the database:

```bash
python manage.py migrate
```

## 3. Create the web app

1. **Web** tab → **Add a new web app** → **Manual configuration** (not "Django") → **Python 3.12**.
2. **Virtualenv**: `/home/yourusername/.virtualenvs/mashura`
3. **WSGI configuration file**: open it, delete everything, and paste the contents of `deploy/pythonanywhere/wsgi.py`, with your username in `BACKEND`.
4. **Security**: turn on **Force HTTPS**.
5. Press **Reload**.

Check it works: `https://yourusername.pythonanywhere.com/api/health` should show `{"ok": true, ...}`.

## 4. Point the Vercel frontend at it

In Vercel: project → **Settings → Environment Variables** → add `BACKEND_URL` = `https://yourusername.pythonanywhere.com` (no trailing slash) for Production. Then **Deployments → Redeploy**: the address is read when the site is built, so a redeploy is required.

Open the Vercel site and sign in.

## Updating

```bash
cd ~/Virtual-CXO && git pull
workon mashura && cd backend && pip install -r requirements.txt && python manage.py migrate
```

Then press **Reload** on the Web tab.

## Limits to know

- **Free accounts can only reach an allowlist of websites.** If Google's Gemini API is not on it, the advisors use pre-written text. Every number is still computed. A paid plan removes the limit.
- **Long requests are cut off after a few minutes.** A board session streams for up to 290 seconds and the browser reconnects, so normal sessions (about a minute with Gemini) are fine.
- **SQLite is a single file**, `backend/db.sqlite3`. Back it up by downloading it from the **Files** tab. It suits a trial with a few users, not production.
- **Logs**: Web tab → **Error log** and **Server log**.

## Moving to AWS later

Follow `deploy/README.md`. To keep the trial's data, export it here and import it on the server:

```bash
python manage.py dumpdata core --indent 1 > mashura-data.json
# on the AWS server, after ./deploy.sh:
docker compose --env-file .env.production exec -T api python manage.py loaddata --format=json - < mashura-data.json
```

Then change Vercel's `BACKEND_URL` to the AWS domain, or stop using Vercel and serve everything from AWS.

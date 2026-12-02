/** Where the Django backend runs. Local default: `python manage.py runserver` on port 8000. */
export const BACKEND_URL = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");

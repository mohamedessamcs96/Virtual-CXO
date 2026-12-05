"""
Django settings for the Mashura backend.

Configuration comes from environment variables. For local development they are also read from
.env files, first match wins: the real environment, backend/.env.local, backend/.env, then the
web app's ../.env.local and ../.env (so one set of files drives both apps on a laptop).
"""

import os
from pathlib import Path

import dj_database_url

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_env_files():
    for f in [BASE_DIR / ".env.local", BASE_DIR / ".env", BASE_DIR.parent / ".env.local", BASE_DIR.parent / ".env"]:
        if not f.is_file():
            continue
        for line in f.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip().removeprefix("export ").strip()
            value = value.strip().strip('"').strip("'")
            os.environ.setdefault(key, value)


_load_env_files()

ON_VERCEL = bool(os.environ.get("VERCEL"))
DEBUG = os.environ.get("DJANGO_DEBUG", "0" if ON_VERCEL else "1") == "1"
# Where a board session runs. By default the request that creates it starts a background thread.
# Hosts that freeze threads once a response is sent (Vercel, PythonAnywhere) set BOARD_RUN_IN_STREAM=1:
# the live-stream request, which stays open while the session runs, starts it instead.
BOARD_RUN_IN_STREAM = ON_VERCEL or os.environ.get("BOARD_RUN_IN_STREAM", "0") == "1"

# AUTH_SECRET signs session cookies. In production there is no fallback: without it nobody can sign in.
AUTH_SECRET = (os.environ.get("AUTH_SECRET") or os.environ.get("DJANGO_SECRET_KEY") or "").strip()
HAS_AUTH_SECRET = bool(AUTH_SECRET)
SECRET_KEY = AUTH_SECRET or "local-development-only-secret"

ALLOWED_HOSTS = [h.strip() for h in os.environ.get("DJANGO_ALLOWED_HOSTS", "*").split(",") if h.strip()]

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "core",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
    "core.middleware.JsonOnlyWrites",
]

ROOT_URLCONF = "mashura.urls"
WSGI_APPLICATION = "mashura.wsgi.application"
APPEND_SLASH = False

# SQLite locally; Postgres in production, from DATABASE_URL or (AWS ECS + RDS) DB_HOST and friends,
# where the password comes from Secrets Manager.
_db_url = os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL") or os.environ.get("DATABASE_POSTGRES_URL")
if _db_url:
    DATABASES = {"default": dj_database_url.parse(_db_url, conn_max_age=60, conn_health_checks=True, ssl_require=not DEBUG)}
elif os.environ.get("DB_HOST"):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "HOST": os.environ["DB_HOST"],
            "PORT": os.environ.get("DB_PORT", "5432"),
            "NAME": os.environ.get("DB_NAME", "mashura"),
            "USER": os.environ.get("DB_USER", "mashura"),
            "PASSWORD": os.environ.get("DB_PASSWORD", ""),
            "CONN_MAX_AGE": 60,
            "CONN_HEALTH_CHECKS": True,
            "OPTIONS": {"sslmode": os.environ.get("DB_SSLMODE", "require")},
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
            "OPTIONS": {"timeout": 20},
        }
    }
_postgres = DATABASES["default"]["ENGINE"].endswith("postgresql")
DATABASE_MODE = "postgres" if _postgres else ("missing" if ON_VERCEL else "sqlite")

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
TIME_ZONE = "UTC"

PASSWORD_HASHERS = [
    "django.contrib.auth.hashers.ScryptPasswordHasher",
    "django.contrib.auth.hashers.PBKDF2PasswordHasher",
]

SESSION_COOKIE_NAME_APP = "mashura_session"
# Secure cookies need HTTPS. DJANGO_SECURE_COOKIES=0 only for a temporary plain-HTTP test deployment.
SECURE_COOKIES = os.environ.get("DJANGO_SECURE_COOKIES", "0" if DEBUG else "1") == "1"
# Behind a load balancer that terminates TLS (AWS ALB) the original scheme arrives in X-Forwarded-Proto.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

STAFF_EMAILS = [e.strip().lower() for e in os.environ.get("STAFF_EMAILS", "").split(",") if e.strip()]
STAFF_DOMAINS = [d.strip().lower().lstrip("@") for d in os.environ.get("STAFF_DOMAINS", "").split(",") if d.strip()]

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "loggers": {"mashura": {"handlers": ["console"], "level": "INFO"}},
}

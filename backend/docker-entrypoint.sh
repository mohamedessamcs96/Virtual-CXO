#!/bin/sh
# Apply database migrations, then serve. Set RUN_MIGRATIONS=0 to skip (e.g. when a separate task runs them).
set -e
if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  python manage.py migrate --noinput
fi
exec gunicorn mashura.wsgi:application -c gunicorn.conf.py

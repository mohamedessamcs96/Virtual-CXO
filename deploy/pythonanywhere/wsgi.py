# Paste this into PythonAnywhere's WSGI configuration file (Web tab → "WSGI configuration file"),
# replacing everything in it. Change YOURUSERNAME to your PythonAnywhere username.
import os
import sys

BACKEND = "/home/YOURUSERNAME/Virtual-CXO/backend"
if BACKEND not in sys.path:
    sys.path.insert(0, BACKEND)
os.chdir(BACKEND)
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "mashura.settings")

from django.core.wsgi import get_wsgi_application  # noqa: E402

application = get_wsgi_application()

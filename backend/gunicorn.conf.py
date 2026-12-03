"""Gunicorn settings for containers (ECS, docker compose).

Threads, not async: board sessions run in a background thread and their progress streams over
server-sent events, so each long-lived stream holds one thread. Two workers × 16 threads handles
~30 concurrent streams per container; scale out with more tasks.
"""

import os

bind = f"0.0.0.0:{os.environ.get('PORT', '8000')}"
workers = int(os.environ.get("GUNICORN_WORKERS", "2"))
worker_class = "gthread"
threads = int(os.environ.get("GUNICORN_THREADS", "16"))
timeout = 300  # a board session's stream can stay open for a few minutes
graceful_timeout = 30
keepalive = 75  # longer than the load balancer's idle timeout is not needed; above its 60s default
accesslog = "-"
errorlog = "-"
forwarded_allow_ips = "*"  # TLS ends at the load balancer; trust its X-Forwarded-* headers

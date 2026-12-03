#!/usr/bin/env bash
# Build and (re)start Mashura on this server. Run from anywhere: ./deploy/deploy.sh
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env.production ]; then
  echo "Missing deploy/.env.production. Copy env.production.example and fill it in." >&2
  exit 1
fi
for key in DOMAIN AUTH_SECRET DB_PASSWORD; do
  if ! grep -Eq "^${key}=.+" .env.production; then
    echo "Set ${key} in deploy/.env.production." >&2
    exit 1
  fi
done

# LLM_PROVIDER=local runs the advisor model on this server (the "llm" service).
if grep -Eq '^LLM_PROVIDER=local' .env.production; then
  export COMPOSE_PROFILES=local-llm
  echo "Advisors: local model (first start downloads it, about 2.5 GB)."
else
  docker compose --env-file .env.production --profile local-llm stop llm >/dev/null 2>&1 || true
  echo "Advisors: Gemini."
fi

docker compose --env-file .env.production up -d --build --remove-orphans
docker image prune -f >/dev/null
docker compose --env-file .env.production ps
echo
for i in $(seq 1 30); do
  if docker compose --env-file .env.production exec -T api python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4).status == 200 else 1)" 2>/dev/null; then
    echo "API healthy. Open https://$(grep -E '^DOMAIN=' .env.production | cut -d= -f2)"
    exit 0
  fi
  sleep 4
done
echo "API not healthy yet. Check: docker compose --env-file .env.production logs api" >&2
exit 1

#!/usr/bin/env bash
# Nightly database backup to S3 (installed as a cron job by the EC2 setup). Usage: backup.sh <bucket>
set -euo pipefail
export PATH="$PATH:/snap/bin"  # the AWS CLI is a snap; cron has a minimal PATH
BUCKET="${1:?usage: backup.sh <s3-bucket>}"
cd "$(dirname "$0")"
STAMP="$(date -u +%Y-%m-%dT%H%M%SZ)"
docker compose --env-file .env.production exec -T db pg_dump -U mashura -d mashura --format=custom \
  | aws s3 cp - "s3://${BUCKET}/postgres/mashura-${STAMP}.dump" --only-show-errors
echo "backup ok: s3://${BUCKET}/postgres/mashura-${STAMP}.dump"

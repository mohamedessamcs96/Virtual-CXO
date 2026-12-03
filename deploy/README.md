# Deploying Mashura on a single AWS EC2 server

Everything runs on one EC2 instance with Docker Compose. There is no load balancer.

```
Internet ──443──▶ Caddy (HTTPS, automatic certificates)
                   ├── /api/* ──▶ api   Django + HiGHS + NumPy (gunicorn)
                   └── /*     ──▶ web   Next.js
                                   api ──▶ db  Postgres 16 (Docker volume on the encrypted disk)
Nightly 03:15 UTC: pg_dump ──▶ S3 bucket (encrypted, kept 30 days)
```

| File | What it is |
| --- | --- |
| `aws-ec2.yml` | CloudFormation template: VPC, firewall (ports 80/443 only), the EC2 instance (Ubuntu 24.04 ARM, encrypted disk), Elastic IP, backup bucket, and Session Manager access |
| `docker-compose.yml` | The four containers |
| `Caddyfile` | HTTPS and routing |
| `env.production.example` | Settings and secrets to fill in (copied to `.env.production`, which is never committed) |
| `deploy.sh` | Builds and (re)starts the containers |
| `backup.sh` | Database backup to S3 (run nightly by cron) |

Rough monthly cost with the defaults (t4g.small, 30 GB disk, Elastic IP): about USD 18–22. Use `t4g.medium` (about USD 12 more) if builds are slow.

## 1. Create the server (once)

1. Sign in to the AWS console and pick a region close to your users, for example **Europe (Frankfurt) eu-central-1** or **Middle East (UAE) me-central-1**.
2. Open **CloudFormation → Create stack → With new resources**.
3. Choose **Upload a template file** and select `deploy/aws-ec2.yml` from this repository.
4. Name the stack `mashura`, keep the defaults, tick **I acknowledge that AWS CloudFormation might create IAM resources**, and create it.
5. When it finishes (about 3 minutes), open the **Outputs** tab and note **PublicIp**.

## 2. Point your domain at it

At your DNS provider, add an **A record** for the domain you will use (for example `app.yourcompany.com`) with the **PublicIp** value. Caddy can only get the HTTPS certificate once this record resolves.

## 3. Install the app (once)

1. In the EC2 console, select the `mashura-server` instance, then **Connect → Session Manager → Connect**. A terminal opens in the browser.
2. Run:

   ```bash
   sudo -iu ubuntu
   cd /opt/mashura
   git clone https://github.com/<your-account>/Virtual-CXO.git app
   cd app/deploy
   cp env.production.example .env.production
   nano .env.production
   ```

   The repository is private, so git will ask for a username and a password. For the password, use a GitHub **fine-grained personal access token** with read-only access to this repository (GitHub → Settings → Developer settings).

3. Fill in `.env.production`:
   - `DOMAIN`: the domain from step 2
   - `AUTH_SECRET`: the output of `openssl rand -base64 48`
   - `DB_PASSWORD`: the output of `openssl rand -hex 24`
   - `LLM_PROVIDER`: `gemini` (default) or `local`. See [Choosing the advisor model](#choosing-the-advisor-model).
   - `GEMINI_API_KEY` and `GEMINI_MODEL`, if you use Gemini
   - `ACME_EMAIL`: your email, for certificate expiry notices

   Save with Ctrl+O, Enter, then Ctrl+X.
4. Start everything:

   ```bash
   ./deploy.sh
   ```

   The first build takes 5–10 minutes on a t4g.small. Then open `https://<your domain>`.

## Updating

```bash
sudo -iu ubuntu
cd /opt/mashura/app && git pull
./deploy/deploy.sh
```

Database migrations run automatically when the API container starts.

## Day-to-day commands (run from `/opt/mashura/app/deploy`)

| Task | Command |
| --- | --- |
| Status | `docker compose --env-file .env.production ps` |
| Logs | `docker compose --env-file .env.production logs -f api` (or `web`, `caddy`, `db`) |
| Restart | `docker compose --env-file .env.production restart` |
| Backup now | `./backup.sh "$(cat /opt/mashura/backup-bucket)"` |
| List backups | `aws s3 ls "s3://$(cat /opt/mashura/backup-bucket)/postgres/"` |

### Restoring a backup

```bash
B="$(cat /opt/mashura/backup-bucket)"
aws s3 cp "s3://$B/postgres/<file>.dump" /tmp/restore.dump
docker compose --env-file .env.production stop api
docker compose --env-file .env.production exec -T db pg_restore -U mashura -d mashura --clean --if-exists < /tmp/restore.dump
docker compose --env-file .env.production start api
```

## Choosing the advisor model

The advisors only write words. Every number comes from the solver and the simulation, whichever model you pick. Set `LLM_PROVIDER` in `.env.production`, then run `./deploy.sh` again to switch.

| | `gemini` (default) | `local` |
| --- | --- | --- |
| Model | Google Gemini (`GEMINI_MODEL`) | Qwen3-4B-Instruct (Q4, about 2.5 GB) on llama.cpp, in the `llm` container |
| Where prompts go | Google | Nowhere: they stay on this server |
| Limits | Your Gemini quota | None; no per-token cost |
| Speed for one board session | About a minute | Several minutes to 15+ on 2 vCPUs |
| Instance needed | t4g.small | 8 GB RAM: t4g.large, or m7g.large (Graviton3, about twice as fast). c7g.xlarge for 4 vCPUs |

To move an existing server to a bigger instance, use the EC2 console: select `mashura-server`, **Instance state → Stop**, then **Actions → Instance settings → Change instance type**, pick the new type, and **Start**. The disk, data and Elastic IP are kept.

Do not resize through a CloudFormation stack update. The template looks up the latest Ubuntu image on every update, and a newer image replaces the server with an empty one.

The first start with `local` downloads the model from Hugging Face (watch with `docker compose --env-file .env.production logs -f llm`). Sessions started before it finishes use pre-written advisor text. `LOCAL_LLM_HF` picks another GGUF model, for example `unsloth/Qwen3-1.7B-GGUF:Q4_K_M` for a faster, weaker model on a 4 GB instance.

## Notes

- **Security.**
  - Only ports 80 and 443 are open, and there is no SSH port: shell access goes through Session Manager.
  - The disk and the backups are encrypted.
  - Postgres is reachable only inside Docker's private network.
  - Session cookies are `Secure` and `HttpOnly`.
- **Single server.** If the instance stops, the site is down until it restarts. Containers restart on their own after a reboot.
  - Data survives reboots and stopping the instance.
  - The disk is kept even if the instance is terminated (`DeleteOnTermination: false`), and the nightly S3 backups are a second copy.
- **Moving the database to RDS later.** Changing the setting doesn't copy your data, so move it first:
  1. Stop writes: `docker compose --env-file .env.production stop web api`.
  2. Export: `docker compose --env-file .env.production exec -T db pg_dump -U mashura -Fc mashura > /tmp/mashura.dump`.
  3. Import into RDS with `pg_restore`, and check that row counts match.
  4. Set `DATABASE_URL=postgres://…` in `.env.production`. The API reads `DATABASE_URL` first.
  5. Run `./deploy.sh` and check the app. Remove the `db` service and its volume only once everything is confirmed.

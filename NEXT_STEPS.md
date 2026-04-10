# Deployment Readiness & Next Steps

This document tracks what has been built toward production deployment and what still needs to be done.

---

## What's Already Done

### Backend Infrastructure

- [x] **FastAPI app** with `/healthz` endpoint, CORS middleware, lifespan handler
- [x] **Async PostgreSQL** via SQLAlchemy 2.0 + asyncpg with connection pooling
- [x] **Alembic migrations** (001–004) covering users, contacts, ignore rules, audit events, usage tracking
- [x] **Cloud SQL support** — config auto-switches between local TCP and Cloud SQL unix socket based on `INSTANCE_CONNECTION_NAME`
- [x] **Redis / Memorystore** integration with graceful degradation (app works without Redis)
- [x] **Docker + docker-compose** for local development (Postgres + Redis + backend)
- [x] **Dockerfile** ready for Cloud Run deployment
- [x] **Environment-based config** via pydantic-settings (local / staging / prod)
- [x] **Admin token guard** on `/debug/*` endpoints in production

### Privacy & Security

- [x] **Privacy logging middleware** — strips all request/response bodies and email content from logs
- [x] **No email content stored** — DB schema enforced, Redis writes guarded with `assert_no_email_content()`
- [x] **Audit events table** — metadata-only action trail (no email content)
- [x] **OAuth tokens never sent to backend** — held only by the Chrome extension

### AI & Usage

- [x] **Gemini 2.5 Flash** integration via Vertex AI (`aiplatform.googleapis.com`)
- [x] **Two-phase AI workflow** — Phase 1 requests context, Phase 2 processes with it
- [x] **Tool use / function calling** for structured email actions
- [x] **Action confirmation flow** — send/draft require user approval before executing
- [x] **Per-user monthly token tracking** — `user_usage` table records tokens per `YYYY-MM`
- [x] **$2/month spend limit per user** — enforced pre-call, returns HTTP 429 when exceeded
- [x] **`GET /usage` endpoint** — exposes current month usage to the client

### Deployment Guide

- [x] **`backend/deploy/README.md`** — full step-by-step guide for Cloud Run + Cloud SQL + Memorystore
- [x] **`backend/deploy/env-vars.md`** — complete environment variable reference

---

## What Still Needs To Be Done

### 1. Google Cloud Setup (one-time)

Follow `backend/deploy/README.md` stages 4–6 in order.

```bash
# Set your project variables first
export PROJECT_ID="your-gcp-project-id"
export REGION="us-central1"
export SERVICE_NAME="argusai-backend"
```

**Stage 4 — Deploy to Cloud Run (no DB yet)**
- Enable Cloud Run, Artifact Registry, Cloud Build APIs
- Create Artifact Registry repo
- Create a service account with logging/monitoring roles
- Build and push the Docker image
- Deploy a smoke-test revision to confirm the container runs

**Stage 5 — Connect Cloud SQL**
- Create a Postgres 15 Cloud SQL instance
- Create the database and user
- Grant `cloudsql.client` to the service account
- Redeploy Cloud Run with `--add-cloudsql-instances`
- Run migrations via Cloud Run Job:
  ```bash
  gcloud run jobs execute ${SERVICE_NAME}-migrate --region=${REGION} --project=${PROJECT_ID} --wait
  ```

**Stage 6 — Connect Memorystore Redis (optional but recommended)**
- Create a Serverless VPC Connector
- Create a Redis Memorystore instance
- Redeploy Cloud Run with `--vpc-connector` and `REDIS_HOST`

---

### 2. Secrets & Environment Variables

Before the final production deploy, set these in Cloud Run (or Secret Manager):

| Variable | Where to get it |
|----------|----------------|
| `GEMINI_API_KEY` | [Vertex AI Console](https://console.cloud.google.com/vertex-ai) |
| `CORS_ORIGINS` | Your Chrome extension ID (from `chrome://extensions/`) |
| `ADMIN_TOKEN` | Generate: `openssl rand -hex 32` |
| `DB_PASSWORD` | Generated during Cloud SQL setup |

**Recommended:** move secrets to GCP Secret Manager instead of plain env vars:
```bash
gcloud secrets create argusai-gemini-key --data-file=-
# Then reference with --set-secrets in gcloud run deploy
```

---

### 3. Chrome Extension — Production Config

- [ ] Get the final extension ID (load unpacked in Chrome, copy from `chrome://extensions/`)
- [ ] Update `extension/manifest.json` with the production OAuth client ID
- [ ] Update backend `CORS_ORIGINS` to the production extension ID
- [ ] Update the extension's backend URL setting to point to the Cloud Run service URL
- [ ] Production build: `pnpm build`

---

### 4. Chrome Web Store Submission

- [ ] Create a developer account at [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
- [ ] Prepare store assets: icon (128×128), screenshots (1280×800 or 640×400), promo banner
- [ ] Write store listing description
- [ ] Submit the `extension/dist/` zip for review
- [ ] After approval, note the permanent extension ID and update `CORS_ORIGINS` in Cloud Run

---

### 5. OAuth Consent Screen — Production

Currently the OAuth consent screen is likely in **Testing** mode (limited to test users). To go live:

- [ ] Complete the Google OAuth verification process
- [ ] Add your privacy policy URL (required for Gmail scopes)
- [ ] Submit for verification — Gmail API scopes (`gmail.modify`, `gmail.compose`) require Google's approval, which can take 1–4 weeks

---

### 6. CI/CD (Optional but Recommended)

Set up automated deploys on push to `main`:

**Option A: Cloud Build**
```yaml
# cloudbuild.yaml
steps:
  - name: 'gcr.io/cloud-builders/docker'
    args: ['build', '-t', '${_IMAGE}', 'backend/']
  - name: 'gcr.io/cloud-builders/docker'
    args: ['push', '${_IMAGE}']
  - name: 'gcr.io/google.com/cloudsdktool/cloud-sdk'
    args: ['run', 'deploy', '${_SERVICE}', '--image', '${_IMAGE}', '--region', '${_REGION}']
```

**Option B: GitHub Actions**
- Use `google-github-actions/deploy-cloudrun` action
- Store GCP service account key as a GitHub secret

---

### 7. Monitoring & Alerting

- [ ] Set up a GCP budget alert at ~80% of your expected monthly spend
- [ ] Create a Cloud Monitoring uptime check on `/healthz`
- [ ] Set an alert policy for Cloud Run error rate > 5%
- [ ] Review Cloud Run logs after first real users: `gcloud run logs tail ${SERVICE_NAME} --region=${REGION}`

---

## Estimated Monthly Cost at Small Scale

| Resource | Config | Est. Cost |
|----------|--------|-----------|
| Cloud Run | 512Mi, ~100 req/day | $0–5 |
| Cloud SQL | db-f1-micro | ~$8 |
| Memorystore Redis | 1GB Basic | ~$35 |
| VPC Connector | Default | ~$7 |
| Vertex AI (Gemini) | Per-user $2 cap | scales with users |
| **Total (infra)** | | **~$50–55/month** |

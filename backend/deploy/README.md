# ArgusAI Cloud Run Deployment Guide

This guide provides step-by-step instructions for deploying ArgusAI backend to Google Cloud Run with Cloud SQL (PostgreSQL) and Memorystore (Redis).

## Prerequisites

1. [Google Cloud SDK](https://cloud.google.com/sdk/docs/install) installed and authenticated
2. A Google Cloud project with billing enabled
3. Docker installed locally (for testing)

## Environment Variables

Set these before running commands:

```bash
# Project configuration
export PROJECT_ID="your-gcp-project-id"
export REGION="us-central1"
export SERVICE_NAME="argusai-backend"

# Cloud SQL
export SQL_INSTANCE_NAME="argusai-db"
export DB_NAME="argusai"
export DB_USER="argusai_user"
export DB_PASSWORD="$(openssl rand -base64 32)"  # Generate secure password

# Redis
export REDIS_INSTANCE_NAME="argusai-redis"
export VPC_CONNECTOR_NAME="argusai-vpc-connector"

# Service Account
export SA_NAME="argusai-cloudrun"
export SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
```

---

## Stage 4: Deploy Hello World to Cloud Run

### 4.1 Enable Required APIs

```bash
gcloud services enable \
    run.googleapis.com \
    artifactregistry.googleapis.com \
    cloudbuild.googleapis.com \
    --project=${PROJECT_ID}
```

### 4.2 Create Artifact Registry Repository

```bash
gcloud artifacts repositories create argusai-repo \
    --repository-format=docker \
    --location=${REGION} \
    --description="ArgusAI container images" \
    --project=${PROJECT_ID}
```

### 4.3 Create Service Account with Minimal IAM

```bash
# Create service account
gcloud iam service-accounts create ${SA_NAME} \
    --display-name="ArgusAI Cloud Run Service Account" \
    --project=${PROJECT_ID}

# Grant minimal permissions (add more as needed in later stages)
gcloud projects add-iam-policy-binding ${PROJECT_ID} \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/logging.logWriter"

gcloud projects add-iam-policy-binding ${PROJECT_ID} \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/monitoring.metricWriter"
```

### 4.4 Build and Push Container Image

```bash
# Configure Docker for Artifact Registry
gcloud auth configure-docker ${REGION}-docker.pkg.dev --quiet

# Build and push (from backend/ directory)
cd backend/
docker build -t ${REGION}-docker.pkg.dev/${PROJECT_ID}/argusai-repo/${SERVICE_NAME}:latest .
docker push ${REGION}-docker.pkg.dev/${PROJECT_ID}/argusai-repo/${SERVICE_NAME}:latest
```

### 4.5 Deploy to Cloud Run (Hello World)

```bash
gcloud run deploy ${SERVICE_NAME} \
    --image=${REGION}-docker.pkg.dev/${PROJECT_ID}/argusai-repo/${SERVICE_NAME}:latest \
    --platform=managed \
    --region=${REGION} \
    --service-account=${SA_EMAIL} \
    --allow-unauthenticated \
    --port=8000 \
    --memory=512Mi \
    --cpu=1 \
    --min-instances=0 \
    --max-instances=10 \
    --set-env-vars="ENV=prod,PORT=8000,DEBUG=false" \
    --project=${PROJECT_ID}
```

### 4.6 Verify Hello World Deployment

```bash
# Get the service URL
SERVICE_URL=$(gcloud run services describe ${SERVICE_NAME} \
    --platform=managed \
    --region=${REGION} \
    --format='value(status.url)' \
    --project=${PROJECT_ID})

# Test health endpoint
curl ${SERVICE_URL}/healthz
# Expected: {"status":"ok"}
```

---

## Stage 5: Integrate with Cloud SQL (PostgreSQL)

### 5.1 Enable Cloud SQL API

```bash
gcloud services enable sqladmin.googleapis.com --project=${PROJECT_ID}
```

### 5.2 Create Cloud SQL Instance

```bash
gcloud sql instances create ${SQL_INSTANCE_NAME} \
    --database-version=POSTGRES_15 \
    --tier=db-f1-micro \
    --region=${REGION} \
    --storage-type=SSD \
    --storage-size=10GB \
    --storage-auto-increase \
    --backup-start-time=03:00 \
    --availability-type=zonal \
    --project=${PROJECT_ID}
```

> **Note:** This creates a small instance. For production, use `--tier=db-custom-2-4096` or higher.

### 5.3 Create Database and User

```bash
# Create database
gcloud sql databases create ${DB_NAME} \
    --instance=${SQL_INSTANCE_NAME} \
    --project=${PROJECT_ID}

# Create user with password
gcloud sql users create ${DB_USER} \
    --instance=${SQL_INSTANCE_NAME} \
    --password="${DB_PASSWORD}" \
    --project=${PROJECT_ID}

# Save the instance connection name
export INSTANCE_CONNECTION_NAME="${PROJECT_ID}:${REGION}:${SQL_INSTANCE_NAME}"
echo "INSTANCE_CONNECTION_NAME=${INSTANCE_CONNECTION_NAME}"
```

### 5.4 Grant Cloud SQL Client Permission

```bash
gcloud projects add-iam-policy-binding ${PROJECT_ID} \
    --member="serviceAccount:${SA_EMAIL}" \
    --role="roles/cloudsql.client"
```

### 5.5 Update Cloud Run with Cloud SQL Integration

```bash
gcloud run deploy ${SERVICE_NAME} \
    --image=${REGION}-docker.pkg.dev/${PROJECT_ID}/argusai-repo/${SERVICE_NAME}:latest \
    --platform=managed \
    --region=${REGION} \
    --service-account=${SA_EMAIL} \
    --allow-unauthenticated \
    --port=8000 \
    --memory=512Mi \
    --cpu=1 \
    --min-instances=0 \
    --max-instances=10 \
    --add-cloudsql-instances=${INSTANCE_CONNECTION_NAME} \
    --set-env-vars="ENV=prod,PORT=8000,DEBUG=false,INSTANCE_CONNECTION_NAME=${INSTANCE_CONNECTION_NAME},DB_NAME=${DB_NAME},DB_USER=${DB_USER},DB_PASSWORD=${DB_PASSWORD}" \
    --project=${PROJECT_ID}
```

### 5.6 Run Migrations

For initial deployment, you can run migrations using Cloud Run Jobs or a one-off container:

```bash
# Option 1: Run migrations via Cloud Run Job (recommended)
gcloud run jobs create ${SERVICE_NAME}-migrate \
    --image=${REGION}-docker.pkg.dev/${PROJECT_ID}/argusai-repo/${SERVICE_NAME}:latest \
    --region=${REGION} \
    --service-account=${SA_EMAIL} \
    --add-cloudsql-instances=${INSTANCE_CONNECTION_NAME} \
    --set-env-vars="INSTANCE_CONNECTION_NAME=${INSTANCE_CONNECTION_NAME},DB_NAME=${DB_NAME},DB_USER=${DB_USER},DB_PASSWORD=${DB_PASSWORD}" \
    --command="uv","run","alembic","upgrade","head" \
    --project=${PROJECT_ID}

gcloud run jobs execute ${SERVICE_NAME}-migrate \
    --region=${REGION} \
    --project=${PROJECT_ID} \
    --wait

# Option 2: Run migrations locally (requires Cloud SQL Proxy)
# See: https://cloud.google.com/sql/docs/postgres/connect-run
```

### 5.7 Verify Database Connection

```bash
# Test debug endpoint (requires ADMIN_TOKEN in prod)
curl "${SERVICE_URL}/debug/db" -H "X-Admin-Token: ${ADMIN_TOKEN}"
# Expected: {"endpoint":"/debug/db","environment":"prod","status":"ok",...}
```

---

## Stage 6: Integrate with Memorystore (Redis)

### 6.1 Enable Required APIs

```bash
gcloud services enable \
    redis.googleapis.com \
    vpcaccess.googleapis.com \
    --project=${PROJECT_ID}
```

### 6.2 Create Serverless VPC Connector

```bash
gcloud compute networks vpc-access connectors create ${VPC_CONNECTOR_NAME} \
    --region=${REGION} \
    --range="10.8.0.0/28" \
    --project=${PROJECT_ID}
```

> **Note:** The IP range must not overlap with existing subnets in your VPC.

### 6.3 Create Memorystore Redis Instance

```bash
gcloud redis instances create ${REDIS_INSTANCE_NAME} \
    --size=1 \
    --region=${REGION} \
    --redis-version=redis_7_0 \
    --project=${PROJECT_ID}

# Get Redis host IP
export REDIS_HOST=$(gcloud redis instances describe ${REDIS_INSTANCE_NAME} \
    --region=${REGION} \
    --format='value(host)' \
    --project=${PROJECT_ID})

export REDIS_PORT=$(gcloud redis instances describe ${REDIS_INSTANCE_NAME} \
    --region=${REGION} \
    --format='value(port)' \
    --project=${PROJECT_ID})

echo "REDIS_HOST=${REDIS_HOST}"
echo "REDIS_PORT=${REDIS_PORT}"
```

### 6.4 Update Cloud Run with VPC Connector and Redis

```bash
gcloud run deploy ${SERVICE_NAME} \
    --image=${REGION}-docker.pkg.dev/${PROJECT_ID}/argusai-repo/${SERVICE_NAME}:latest \
    --platform=managed \
    --region=${REGION} \
    --service-account=${SA_EMAIL} \
    --allow-unauthenticated \
    --port=8000 \
    --memory=512Mi \
    --cpu=1 \
    --min-instances=0 \
    --max-instances=10 \
    --add-cloudsql-instances=${INSTANCE_CONNECTION_NAME} \
    --vpc-connector=${VPC_CONNECTOR_NAME} \
    --vpc-egress=private-ranges-only \
    --set-env-vars="ENV=prod,PORT=8000,DEBUG=false,INSTANCE_CONNECTION_NAME=${INSTANCE_CONNECTION_NAME},DB_NAME=${DB_NAME},DB_USER=${DB_USER},DB_PASSWORD=${DB_PASSWORD},REDIS_HOST=${REDIS_HOST},REDIS_PORT=${REDIS_PORT},SESSION_TTL_SECONDS=3600" \
    --project=${PROJECT_ID}
```

### 6.5 Verify Redis Connection

```bash
# Test debug endpoint (requires ADMIN_TOKEN in prod)
curl "${SERVICE_URL}/debug/redis" -H "X-Admin-Token: ${ADMIN_TOKEN}"
# Expected: {"endpoint":"/debug/redis","environment":"prod","status":"ok",...}
```

---

## Rollback

### Rollback Cloud Run to Previous Revision

```bash
# List revisions
gcloud run revisions list \
    --service=${SERVICE_NAME} \
    --region=${REGION} \
    --project=${PROJECT_ID}

# Rollback to specific revision
gcloud run services update-traffic ${SERVICE_NAME} \
    --to-revisions=<REVISION_NAME>=100 \
    --region=${REGION} \
    --project=${PROJECT_ID}
```

### View Logs

> **Privacy Note:** Logs are safe to view. The `PrivacyLoggingMiddleware` ensures only
> non-sensitive data is logged: HTTP method, path, status code, and duration.
> Request bodies, response bodies, email content, and prompts are NEVER logged.

```bash
# View Cloud Run logs (safe - no email content)
gcloud run logs read ${SERVICE_NAME} \
    --region=${REGION} \
    --project=${PROJECT_ID} \
    --limit=100

# Stream logs (safe - no email content)
gcloud run logs tail ${SERVICE_NAME} \
    --region=${REGION} \
    --project=${PROJECT_ID}
```

**What you'll see in logs:**
- `request_completed` entries with method, path, status_code, duration_ms
- Application startup/shutdown messages
- Database connection status
- Error messages (without sensitive context)

**What you will NOT see:**
- Email bodies, subjects, or snippets
- User prompts or AI responses
- Request/response payloads
- Authentication tokens

### View Metrics

Access Cloud Run metrics in the Google Cloud Console (performance data only, no email content):
- **Console URL:** `https://console.cloud.google.com/run/detail/${REGION}/${SERVICE_NAME}/metrics?project=${PROJECT_ID}`

---

## Local Development vs Production

| Setting | Local (docker-compose) | Production (Cloud Run) |
|---------|------------------------|------------------------|
| ENV | `local` | `prod` |
| DATABASE_URL | `postgresql+asyncpg://...@db:5432/...` | Not used |
| INSTANCE_CONNECTION_NAME | Not set | `project:region:instance` |
| DB_NAME/DB_USER/DB_PASSWORD | Not set | Cloud SQL credentials |
| REDIS_HOST | `redis` (container name) | `10.x.x.x` (Memorystore IP) |
| REDIS_PORT | `6379` | `6379` |
| DEBUG | `true` | `false` |
| ADMIN_TOKEN | Not required | Required for /debug/* |

### Running Locally

```bash
cd backend/

# Start all services (Postgres + Redis + Backend)
docker-compose up -d

# View logs
docker-compose logs -f backend

# Run migrations manually (if needed)
docker-compose exec backend uv run alembic upgrade head

# Test endpoints
curl http://localhost:8000/healthz
curl http://localhost:8000/debug/db
curl http://localhost:8000/debug/redis
```

---

## Security Notes

1. **ADMIN_TOKEN**: Generate a secure token for production:
   ```bash
   export ADMIN_TOKEN=$(openssl rand -hex 32)
   ```

2. **Secrets Management**: For production, consider using Secret Manager:
   ```bash
   gcloud secrets create argusai-db-password --data-file=-
   # Then reference in Cloud Run with --set-secrets
   ```

3. **Private Networking**: The VPC connector ensures Redis traffic stays within Google's network.

4. **IAM**: The service account has minimal permissions. Add more as needed for Gemini API, etc.

---

## Estimated Monthly Costs (Development/Small Scale)

| Resource | Tier | Estimated Cost |
|----------|------|---------------|
| Cloud Run | 512Mi, ~10 req/day | $0-5/month |
| Cloud SQL | db-f1-micro | ~$8/month |
| Memorystore Redis | 1GB Basic | ~$35/month |
| VPC Connector | Default | ~$7/month |
| **Total** | | **~$50-55/month** |

> For production, scale up Cloud SQL tier and increase Cloud Run min-instances.

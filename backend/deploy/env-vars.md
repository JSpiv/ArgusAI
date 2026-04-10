# ArgusAI Environment Variables Contract

This document defines all environment variables used by the ArgusAI backend.

## Required Variables

### Environment Configuration

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `ENV` | string | `local` | Environment name: `local`, `staging`, or `prod` |
| `PORT` | int | `8000` | Port for the HTTP server (Cloud Run sets this automatically) |
| `DEBUG` | bool | `false` | Enable debug mode (verbose logging, SQL echo) |

### Database - Local Development

| Variable | Type | Required | Description |
|----------|------|----------|-------------|
| `DATABASE_URL` | string | No* | Full PostgreSQL connection URL for local development |

*Required only if `INSTANCE_CONNECTION_NAME` is not set.

Example: `postgresql+asyncpg://user:password@localhost:5432/dbname`

### Database - Cloud SQL (Production)

| Variable | Type | Required | Description |
|----------|------|----------|-------------|
| `INSTANCE_CONNECTION_NAME` | string | No* | Cloud SQL instance connection name |
| `DB_NAME` | string | No* | Database name |
| `DB_USER` | string | No* | Database username |
| `DB_PASSWORD` | string | No* | Database password |

*Required only for Cloud SQL connections. When set, these override `DATABASE_URL`.

Example `INSTANCE_CONNECTION_NAME`: `my-project:us-central1:my-instance`

### Redis / Memorystore

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `REDIS_HOST` | string | None | Redis server hostname or IP |
| `REDIS_PORT` | int | `6379` | Redis server port |
| `REDIS_PASSWORD` | string | None | Redis password (usually not needed for Memorystore in VPC) |

When `REDIS_HOST` is not set, Redis features (rate limiting, sessions) are disabled but the app still works.

### Session Configuration

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `SESSION_TTL_SECONDS` | int | `3600` | Session time-to-live in Redis (1 hour default) |

## Optional Variables

### API Keys

| Variable | Type | Description |
|----------|------|-------------|
| `GEMINI_API_KEY` | string | Google Gemini API key for LLM features |
| `ANTHROPIC_API_KEY` | string | Anthropic API key (if using Claude) |

### Google Cloud

| Variable | Type | Description |
|----------|------|-------------|
| `GOOGLE_APPLICATION_CREDENTIALS` | string | Path to service account JSON file |

### CORS

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `CORS_ORIGINS` | string | `chrome-extension://...` | Comma-separated list of allowed origins |

Example: `chrome-extension://abc123,https://app.example.com`

### Admin/Debug

| Variable | Type | Description |
|----------|------|-------------|
| `ADMIN_TOKEN` | string | Secret token for accessing `/debug/*` endpoints in production |

When `ENV=prod` and `ADMIN_TOKEN` is set, debug endpoints require `X-Admin-Token` header.

---

## Environment Examples

### Local Development (docker-compose)

```env
ENV=local
PORT=8000
DEBUG=true
DATABASE_URL=postgresql+asyncpg://gmail_secretary:secretpassword@db:5432/gmail_secretary
REDIS_HOST=redis
REDIS_PORT=6379
SESSION_TTL_SECONDS=3600
GEMINI_API_KEY=your-api-key
CORS_ORIGINS=chrome-extension://your-extension-id
```

### Staging (Cloud Run)

```env
ENV=staging
PORT=8000
DEBUG=false
INSTANCE_CONNECTION_NAME=my-project:us-central1:argusai-db-staging
DB_NAME=argusai_staging
DB_USER=argusai_user
DB_PASSWORD=<secure-password>
REDIS_HOST=10.0.0.3
REDIS_PORT=6379
SESSION_TTL_SECONDS=3600
GEMINI_API_KEY=your-api-key
CORS_ORIGINS=chrome-extension://your-extension-id
ADMIN_TOKEN=<secure-token>
```

### Production (Cloud Run)

```env
ENV=prod
PORT=8000
DEBUG=false
INSTANCE_CONNECTION_NAME=my-project:us-central1:argusai-db
DB_NAME=argusai
DB_USER=argusai_user
DB_PASSWORD=<secure-password>
REDIS_HOST=10.0.0.5
REDIS_PORT=6379
SESSION_TTL_SECONDS=3600
GEMINI_API_KEY=your-api-key
CORS_ORIGINS=chrome-extension://your-extension-id
ADMIN_TOKEN=<secure-token>
```

---

## Connection Logic

The backend determines database connection method at startup:

```
IF INSTANCE_CONNECTION_NAME is set:
    → Use Cloud SQL unix socket
    → URL: postgresql+asyncpg://user:pass@/db?host=/cloudsql/PROJECT:REGION:INSTANCE
ELSE:
    → Use DATABASE_URL directly (tcp connection)
    → URL: postgresql+asyncpg://user:pass@host:port/db
```

Redis connection:

```
IF REDIS_HOST is set:
    → Connect to Redis
    → Enable rate limiting, sessions, idempotency
ELSE:
    → Redis features disabled
    → App still works (fail open for rate limiting)
```

---

## Privacy Enforcement

These environment variables should NEVER contain email content:

- All `DB_*` variables: credentials only, never email content
- `REDIS_HOST/PORT/PASSWORD`: connection info only

The backend enforces this with `assert_no_email_content()` before any Redis write.

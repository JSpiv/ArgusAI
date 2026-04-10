# ArgusAI

An AI-powered email assistant Chrome extension. Talk to your inbox in plain English — summarize emails, draft replies, manage contacts, and set filters without leaving Gmail or Outlook.

Built with a FastAPI backend, Google Gemini 2.5 Flash, and a Chrome MV3 extension. Designed for multi-user deployment on Google Cloud Run.

---

## Features

- **Natural language email control** — "Summarize today's unread", "Draft a reply to John saying I'll be late"
- **Two-phase AI workflow** — Gemini first decides what context it needs, then acts on it
- **Action confirmation** — destructive actions (sending, drafting) require explicit user approval
- **Ignore lists** — filter out senders or entire domains
- **Contact mapping** — use names instead of email addresses
- **Gmail + Outlook** support
- **Per-user usage limits** — $2/month cap per user with live token tracking

## Privacy

Email content is never stored or logged. The backend stores only:

- Email address (for user identification)
- Ignore rules and contacts (user-configured)
- Token usage counts (no content)

OAuth tokens stay in the browser. Conversation history stays in the browser session. All logs are scrubbed of request/response bodies by middleware.

---

## Architecture

```
Chrome Extension (MV3)
  ├── Side Panel (chat UI)
  ├── Options Page (contacts, ignore rules)
  └── Background Service Worker (OAuth)
        │
        ├── Gmail / Outlook REST APIs (direct, via chrome.identity token)
        │
        └── ArgusAI Backend (FastAPI)
              ├── Gemini 2.5 Flash (AI reasoning + tool use)
              ├── PostgreSQL (users, contacts, rules, usage)
              └── Redis / Memorystore (rate limiting, sessions — optional)
```

---

## Local Development

### Prerequisites

- [uv](https://docs.astral.sh/uv/) (Python package manager)
- [pnpm](https://pnpm.io/) (Node package manager)
- [Docker + Docker Compose](https://docs.docker.com/get-docker/)
- A Google Cloud project with billing enabled
- A Gemini API key from [Vertex AI](https://console.cloud.google.com/vertex-ai)

### 1. Install dependencies

```bash
# Backend
cd backend
uv sync

# Extension
cd extension
pnpm install
```

### 2. Configure the backend

Create `backend/.env`:

```env
ENV=local
DATABASE_URL=postgresql+asyncpg://gmail_secretary:secretpassword@localhost:5432/gmail_secretary
GEMINI_API_KEY=your-gemini-api-key
CORS_ORIGINS=chrome-extension://your-extension-id
DEBUG=true
```

### 3. Start the backend

```bash
cd backend

# Start Postgres + Redis + backend
docker compose up -d

# Run migrations
uv run alembic upgrade head

# Or run the backend directly (if DB is already running)
uv run uvicorn app.main:app --reload --port 8000
```

Verify: `curl http://localhost:8000/healthz`

### 4. Configure the extension

Update `extension/manifest.json` with your Google OAuth client ID:

```json
{
  "oauth2": {
    "client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com"
  }
}
```

Enable these APIs in your Google Cloud project:
- Gmail API
- Vertex AI API (for Gemini)

Create an OAuth 2.0 Client ID (type: Chrome Extension) and configure the consent screen with these scopes:
- `https://www.googleapis.com/auth/gmail.readonly`
- `https://www.googleapis.com/auth/gmail.modify`
- `https://www.googleapis.com/auth/gmail.compose`
- `https://www.googleapis.com/auth/userinfo.email`

### 5. Build and load the extension

```bash
cd extension
pnpm build
```

Load in Chrome:
1. Go to `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** → select `extension/dist/`
4. Copy the extension ID and update `CORS_ORIGINS` in your `.env`

---

## API Reference

| Method | Path | Description |
|--------|------|-------------|
| GET | `/healthz` | Health check |
| POST | `/session/init` | Create or look up user |
| GET | `/ignore-rules` | List ignore rules |
| POST | `/ignore-rules` | Add ignore rule |
| DELETE | `/ignore-rules/{id}` | Delete ignore rule |
| GET | `/contacts` | List contacts |
| POST | `/contacts` | Add contact |
| DELETE | `/contacts/{id}` | Delete contact |
| POST | `/contacts/import` | Bulk import contacts |
| POST | `/assistant/handle` | Process a prompt (Phase 1 or 2) |
| POST | `/assistant/confirm` | Approve or deny a pending action |
| GET | `/usage` | Get current month token usage for a user |

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Extension | TypeScript, Chrome MV3, Webpack |
| Backend | Python 3.11+, FastAPI, uv |
| AI | Google Gemini 2.5 Flash (Vertex AI) |
| Database | PostgreSQL 15, SQLAlchemy 2.0 async, Alembic |
| Cache | Redis / Google Memorystore (optional) |
| Deployment | Google Cloud Run, Cloud SQL, Artifact Registry |
| Local Dev | Docker Compose |

---

## Deployment

See [backend/deploy/README.md](backend/deploy/README.md) for the full step-by-step Cloud Run deployment guide, including Cloud SQL and Memorystore setup.

See [NEXT_STEPS.md](NEXT_STEPS.md) for the current deployment readiness status and remaining steps.

---

## License

MIT

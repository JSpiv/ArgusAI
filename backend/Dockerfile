# ============== Single Dockerfile for both local dev and Cloud Run ==============


FROM python:3.11-slim

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y \
    gcc \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/* \
    && curl -LsSf https://astral.sh/uv/install.sh | sh

# Add uv to PATH
ENV PATH="/root/.local/bin:$PATH"

# Copy dependency files first (better layer caching)
COPY pyproject.toml .
COPY requirements.txt .

# Install dependencies (including dev deps for local development)
# Cloud Run will work fine with dev deps, they're just not used
RUN uv sync

# Copy application code
COPY app/ ./app/
COPY alembic/ ./alembic/
COPY alembic.ini .

# Cloud Run sets PORT env var, default to 8000
ENV PORT=8000

# Expose the port
EXPOSE ${PORT}

# Health check for container orchestration
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:${PORT}/healthz || exit 1

# Default production command (no reload)
# docker-compose will override this with --reload for local dev
CMD ["sh", "-c", "uv run uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]

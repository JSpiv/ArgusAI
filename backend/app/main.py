from fastapi import FastAPI, Request, status, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from contextlib import asynccontextmanager
import logging
import os
from typing import Optional

from app.config import settings
from app.api.shared import router
from app.api.routes.google import router as google_router
from app.api.routes.outlook import router as outlook_router
from app.api.deps import init_db, check_db_connection
from app.services.redis_client import get_redis
from app.utils.security import PrivacyLoggingMiddleware, setup_production_logging

# Setup production-safe logging (no email content in logs)
if not settings.debug:
    setup_production_logging()
else:
    logging.basicConfig(level=logging.INFO)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan handler for startup and shutdown."""
    # Startup
    logger.info(f"CORS Origins configured: {settings.cors_origins_list}")
    await init_db()
    yield
    # Shutdown (cleanup if needed)


app = FastAPI(
    title="ArgusAI Email API",
    description="Backend API for the ArgusAI Email Assistant Chrome Extension",
    version="1.0.0",
    lifespan=lifespan,
)

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Add privacy-safe logging middleware (logs method, path, status, timing only)
app.add_middleware(PrivacyLoggingMiddleware)


# Add validation error handler to log details (without exposing request body)
@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    """Log validation errors for debugging."""
    logger.error(f"Validation error on {request.url.path}: {exc.errors()}")
    # Don't include body in response - might contain sensitive data
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={"detail": exc.errors()},
    )

# Include API routes
app.include_router(router)  # Shared routes (session, contacts, ignore rules, assistant)
app.include_router(google_router)  # Gmail-specific routes
app.include_router(outlook_router)  # Outlook-specific routes


@app.get("/healthz")
async def healthz():
    """
    Lightweight health check for Cloud Run / load balancers.

    Does NOT touch:
    - Database
    - External services
    - Any potentially slow operations
    """
    return {"status": "ok"}


# ============== Debug Endpoints ==============

def _verify_debug_access(x_admin_token: Optional[str] = None) -> None:
    """
    Verify access to debug endpoints.

    Access is allowed if:
    - ENV is not "prod" (local/staging), OR
    - Valid X-Admin-Token header is provided

    Raises:
        HTTPException: If access is denied
    """
    if not settings.is_production:
        # Allow in non-production environments
        return

    # In production, require admin token
    if not settings.admin_token:
        raise HTTPException(
            status_code=503,
            detail="Debug endpoints disabled in production (no ADMIN_TOKEN configured)"
        )

    if x_admin_token != settings.admin_token:
        raise HTTPException(
            status_code=403,
            detail="Invalid or missing X-Admin-Token header"
        )


@app.get("/debug/db")
async def debug_db(x_admin_token: Optional[str] = Header(None)):
    """
    Check database connectivity and return basic stats.

    Guarded: Only accessible in non-prod OR with valid X-Admin-Token.

    Returns only non-sensitive information:
    - Connection status
    - Connection type (local vs cloud_sql)
    - Pool class name
    """
    _verify_debug_access(x_admin_token)

    stats = await check_db_connection()
    return {
        "endpoint": "/debug/db",
        "environment": settings.env,
        **stats
    }


@app.get("/debug/redis")
async def debug_redis(x_admin_token: Optional[str] = Header(None)):
    """
    Check Redis connectivity and return basic stats.

    Guarded: Only accessible in non-prod OR with valid X-Admin-Token.

    Returns only non-sensitive information:
    - Connection status
    - Memory usage (human readable)
    - Connected clients count
    """
    _verify_debug_access(x_admin_token)

    redis = get_redis()
    stats = redis.get_stats()

    return {
        "endpoint": "/debug/redis",
        "environment": settings.env,
        **stats
    }


# ============== Production Entrypoint ==============

if __name__ == "__main__":
    import uvicorn

    # Cloud Run sets PORT env var
    port = int(os.environ.get("PORT", 8000))

    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=port,
        log_level="info",
        # No reload in production
        reload=settings.debug,
    )

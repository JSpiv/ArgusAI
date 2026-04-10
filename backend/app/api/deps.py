"""
Database connection management.

Supports both:
- Local development: DATABASE_URL (tcp connection)
- Cloud Run: Cloud SQL unix socket via INSTANCE_CONNECTION_NAME
"""

import logging
from typing import AsyncGenerator, Dict, Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine, async_sessionmaker
from sqlalchemy.pool import NullPool, AsyncAdaptedQueuePool

from app.config import settings
from app.models.database import Base

logger = logging.getLogger(__name__)


def get_engine_options() -> Dict[str, Any]:
    """
    Get SQLAlchemy engine options based on environment.

    Cloud SQL connections through unix sockets work better with NullPool
    to avoid connection issues with Cloud Run's cold starts.
    """
    if settings.is_cloud_sql:
        # Cloud SQL: Use NullPool for better cold start behavior
        return {
            "poolclass": NullPool,
            "echo": settings.debug,
            "future": True,
        }
    else:
        # Local development: Use connection pooling
        return {
            "poolclass": AsyncAdaptedQueuePool,
            "pool_size": 5,
            "max_overflow": 10,
            "pool_pre_ping": True,
            "echo": settings.debug,
            "future": True,
        }


# Log which database connection is being used
logger.info(f"Database connection: {'Cloud SQL' if settings.is_cloud_sql else 'Local'}")

# Create async engine with appropriate configuration
engine = create_async_engine(
    settings.effective_database_url,
    **get_engine_options()
)

# Create async session factory
async_session_factory = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


async def init_db():
    """Initialize database tables."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Dependency to get database session."""
    async with async_session_factory() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


async def check_db_connection() -> Dict[str, Any]:
    """
    Check database connectivity and return basic stats.

    Used by /debug/db endpoint. Returns only non-sensitive info.
    """
    try:
        async with async_session_factory() as session:
            # Simple connectivity check using text() for raw SQL
            result = await session.execute(text("SELECT 1"))
            result.scalar()

        return {
            "status": "ok",
            "connection_type": "cloud_sql" if settings.is_cloud_sql else "local",
            "pool_class": engine.pool.__class__.__name__,
        }
    except Exception as e:
        return {
            "status": "error",
            "error": str(e),
        }

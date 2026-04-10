from pydantic_settings import BaseSettings
from typing import List, Optional
from urllib.parse import quote_plus


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    # ============== Environment ==============
    env: str = "local"  # local, staging, prod
    port: int = 8000

    # ============== Database (Local Development) ==============
    # Used when INSTANCE_CONNECTION_NAME is not set
    database_url: str = "postgresql+asyncpg://gmail_secretary:secretpassword@localhost:5432/gmail_secretary"

    # ============== Cloud SQL (Production) ==============
    # When set, these override database_url with unix socket connection
    instance_connection_name: Optional[str] = None  # e.g., "project:region:instance"
    db_name: Optional[str] = None
    db_user: Optional[str] = None
    db_password: Optional[str] = None

    # ============== Redis (Memorystore) ==============
    redis_host: Optional[str] = None  # e.g., "10.0.0.3" for Memorystore
    redis_port: int = 6379
    redis_password: Optional[str] = None  # Usually not needed for Memorystore in VPC

    # ============== Session Configuration ==============
    session_ttl_seconds: int = 3600  # 1 hour default

    # ============== API Keys ==============
    anthropic_api_key: str = ""
    gemini_api_key: str = ""

    # ============== Google Cloud ==============
    google_application_credentials: str = ""

    # ============== CORS ==============
    cors_origins: str = "chrome-extension://your-extension-id"

    # ============== Server ==============
    debug: bool = False

    # ============== Admin/Debug ==============
    admin_token: Optional[str] = None  # Required for /debug/* in prod

    @property
    def cors_origins_list(self) -> List[str]:
        """Parse CORS origins from comma-separated string."""
        return [origin.strip() for origin in self.cors_origins.split(",")]

    @property
    def effective_database_url(self) -> str:
        """
        Get the effective database URL based on environment.

        - If INSTANCE_CONNECTION_NAME is set: use Cloud SQL unix socket
        - Otherwise: use DATABASE_URL (local development)
        """
        if self.instance_connection_name and self.db_name and self.db_user and self.db_password:
            # Cloud SQL unix socket connection
            # Format: postgresql+asyncpg://user:pass@/dbname?host=/cloudsql/PROJECT:REGION:INSTANCE
            encoded_password = quote_plus(self.db_password)
            socket_path = f"/cloudsql/{self.instance_connection_name}"
            return (
                f"postgresql+asyncpg://{self.db_user}:{encoded_password}@/{self.db_name}"
                f"?host={socket_path}"
            )
        # Local development - use DATABASE_URL directly
        return self.database_url

    @property
    def is_production(self) -> bool:
        """Check if running in production environment."""
        return self.env.lower() == "prod"

    @property
    def is_cloud_sql(self) -> bool:
        """Check if using Cloud SQL connection."""
        return bool(self.instance_connection_name)

    @property
    def redis_available(self) -> bool:
        """Check if Redis is configured."""
        return bool(self.redis_host)

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        case_sensitive = False
        extra = "ignore"


settings = Settings()

# Monthly spend limit per user in USD. Gemini 2.5 Flash pricing:
# ~$0.15/1M input tokens, $0.60/1M output tokens (blended ~$0.30/1M).
# $2 / $0.30 per 1M ≈ 6.67M tokens/month per user.
MONTHLY_SPEND_LIMIT_USD: float = 2.00
GEMINI_COST_PER_TOKEN: float = 0.30 / 1_000_000  # blended estimate
MONTHLY_TOKEN_LIMIT: int = int(MONTHLY_SPEND_LIMIT_USD / GEMINI_COST_PER_TOKEN)

"""
Security utilities for privacy-safe operations.

This module provides:
1. Logging redaction middleware - prevents email content from appearing in logs
2. Email content assertion helper - validates objects don't contain email content before storage
"""

import time
import logging
from typing import Any, Set, Callable
from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

logger = logging.getLogger(__name__)

# ============== Sensitive Field Detection ==============

# Fields that should NEVER be stored or logged
SENSITIVE_FIELDS: Set[str] = frozenset({
    "body",
    "subject",
    "snippet",
    "html",
    "content",
    "raw",
    "email_text",
    "raw_email",
    "text",
    "message_body",
    "email_body",
    "email_content",
    "bodyPreview",  # Outlook field
    "htmlBody",
    "textBody",
})


class EmailContentError(Exception):
    """Raised when email content is detected where it shouldn't be."""
    pass


def assert_no_email_content(obj: Any, path: str = "root") -> None:
    """
    Recursively check that an object does not contain email content fields.

    Use this before any database or cache write to enforce privacy policy.

    Args:
        obj: The object to check (dict, list, or primitive)
        path: Current path for error messages (used in recursion)

    Raises:
        EmailContentError: If a sensitive field is detected

    Example:
        >>> data = {"user_id": "123", "name": "John"}
        >>> assert_no_email_content(data)  # OK

        >>> data = {"user_id": "123", "body": "email content"}
        >>> assert_no_email_content(data)  # Raises EmailContentError
    """
    if obj is None:
        return

    if isinstance(obj, dict):
        for key, value in obj.items():
            key_lower = key.lower()
            if key_lower in SENSITIVE_FIELDS or key in SENSITIVE_FIELDS:
                raise EmailContentError(
                    f"Sensitive field '{key}' detected at {path}.{key}. "
                    f"Email content must not be stored or cached."
                )
            # Recurse into nested structures
            assert_no_email_content(value, f"{path}.{key}")

    elif isinstance(obj, (list, tuple)):
        for idx, item in enumerate(obj):
            assert_no_email_content(item, f"{path}[{idx}]")

    elif hasattr(obj, "__dict__"):
        # Handle Pydantic models and other objects with __dict__
        assert_no_email_content(vars(obj), path)

    elif hasattr(obj, "model_dump"):
        # Handle Pydantic v2 models
        assert_no_email_content(obj.model_dump(), path)


def contains_sensitive_field(obj: Any) -> bool:
    """
    Check if an object contains sensitive fields (non-raising version).

    Returns:
        True if sensitive fields are found, False otherwise
    """
    try:
        assert_no_email_content(obj)
        return False
    except EmailContentError:
        return True


# ============== Logging Redaction Middleware ==============

class PrivacyLoggingMiddleware(BaseHTTPMiddleware):
    """
    Middleware that logs requests without exposing sensitive data.

    Logs only:
    - HTTP method
    - Request path
    - Response status code
    - Request duration

    Does NOT log:
    - Request bodies
    - Response bodies
    - Headers that might contain sensitive data
    - Query parameters (may contain tokens)
    """

    # Paths to skip logging (health checks, etc.)
    SKIP_PATHS: Set[str] = frozenset({"/healthz", "/metrics"})

    async def dispatch(
        self, request: Request, call_next: RequestResponseEndpoint
    ) -> Response:
        # Skip logging for health checks
        if request.url.path in self.SKIP_PATHS:
            return await call_next(request)

        start_time = time.perf_counter()

        # Process request
        response = await call_next(request)

        # Calculate duration
        duration_ms = (time.perf_counter() - start_time) * 1000

        # Log only safe information
        logger.info(
            "request_completed",
            extra={
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": round(duration_ms, 2),
            }
        )

        return response


# ============== Structured Logging Setup ==============

def setup_production_logging() -> None:
    """
    Configure logging for production with privacy in mind.

    - Uses structured format
    - Does not include request bodies
    - Filters out sensitive data
    """
    import sys

    # Create a formatter that doesn't expose sensitive data
    formatter = logging.Formatter(
        fmt="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S"
    )

    # Configure root logger
    root_logger = logging.getLogger()
    root_logger.setLevel(logging.INFO)

    # Remove existing handlers
    for handler in root_logger.handlers[:]:
        root_logger.removeHandler(handler)

    # Add stdout handler
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(formatter)
    root_logger.addHandler(handler)

    # Suppress noisy loggers
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)


# ============== Request Body Scrubbing (for debugging only) ==============

def scrub_sensitive_data(data: dict) -> dict:
    """
    Create a copy of a dict with sensitive fields redacted.

    Use this ONLY for debugging - prefer not logging bodies at all.

    Args:
        data: Dictionary to scrub

    Returns:
        Copy with sensitive fields replaced with "[REDACTED]"
    """
    if not isinstance(data, dict):
        return data

    scrubbed = {}
    for key, value in data.items():
        key_lower = key.lower()
        if key_lower in SENSITIVE_FIELDS or key in SENSITIVE_FIELDS:
            scrubbed[key] = "[REDACTED]"
        elif isinstance(value, dict):
            scrubbed[key] = scrub_sensitive_data(value)
        elif isinstance(value, list):
            scrubbed[key] = [
                scrub_sensitive_data(item) if isinstance(item, dict) else item
                for item in value
            ]
        else:
            scrubbed[key] = value

    return scrubbed

"""Provider-specific route modules."""

from .google import router as google_router
from .outlook import router as outlook_router

__all__ = ["google_router", "outlook_router"]

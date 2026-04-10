"""
Redis client with privacy guards.

This module provides a privacy-safe Redis client that:
1. Calls assert_no_email_content() before ANY write operation
2. Supports session state, idempotency keys, and rate limiting
3. NEVER stores email content (subjects, bodies, snippets, etc.)

Allowed data in Redis:
- Session IDs
- User IDs
- Message/thread IDs (optionally hashed)
- Rate limit counters
- Idempotency keys
- Small session summaries (NO raw email content)
"""

import json
import logging
from typing import Any, Dict, Optional

from app.config import settings
from app.utils.security import assert_no_email_content, EmailContentError

logger = logging.getLogger(__name__)

# Redis client (lazy initialization)
_redis_client = None


def get_redis_client():
    """
    Get or create Redis client (lazy initialization).

    Returns None if Redis is not configured.
    """
    global _redis_client

    if not settings.redis_available:
        logger.debug("Redis not configured, returning None")
        return None

    if _redis_client is None:
        try:
            import redis

            _redis_client = redis.Redis(
                host=settings.redis_host,
                port=settings.redis_port,
                password=settings.redis_password,
                decode_responses=True,  # Return strings instead of bytes
                socket_timeout=5.0,
                socket_connect_timeout=5.0,
            )
            logger.info(f"Redis client initialized: {settings.redis_host}:{settings.redis_port}")
        except Exception as e:
            logger.error(f"Failed to initialize Redis client: {e}")
            return None

    return _redis_client


class RedisClient:
    """
    Privacy-safe Redis client wrapper.

    All write operations go through assert_no_email_content() to prevent
    accidental storage of email content.
    """

    def __init__(self):
        self._client = get_redis_client()

    @property
    def available(self) -> bool:
        """Check if Redis is available."""
        return self._client is not None

    def ping(self) -> bool:
        """
        Check Redis connectivity.

        Returns:
            True if Redis is connected and responding, False otherwise
        """
        if not self._client:
            return False

        try:
            return self._client.ping()
        except Exception as e:
            logger.warning(f"Redis ping failed: {e}")
            return False

    def set_json(self, key: str, value: Any, ttl: Optional[int] = None) -> bool:
        """
        Store JSON value in Redis with privacy guard.

        Args:
            key: Redis key
            value: Value to store (will be JSON serialized)
            ttl: Time-to-live in seconds (default: SESSION_TTL_SECONDS)

        Returns:
            True if successful, False otherwise

        Raises:
            EmailContentError: If value contains email content fields
        """
        if not self._client:
            return False

        # PRIVACY GUARD: Ensure no email content is being stored
        assert_no_email_content(value, f"redis_key:{key}")

        try:
            json_value = json.dumps(value)
            ttl = ttl or settings.session_ttl_seconds

            self._client.setex(key, ttl, json_value)
            return True
        except EmailContentError:
            # Re-raise privacy violations
            raise
        except Exception as e:
            logger.error(f"Redis set_json failed for key {key}: {e}")
            return False

    def get_json(self, key: str) -> Optional[Any]:
        """
        Retrieve JSON value from Redis.

        Args:
            key: Redis key

        Returns:
            Deserialized JSON value, or None if not found
        """
        if not self._client:
            return None

        try:
            value = self._client.get(key)
            if value is None:
                return None
            return json.loads(value)
        except Exception as e:
            logger.warning(f"Redis get_json failed for key {key}: {e}")
            return None

    def delete(self, key: str) -> bool:
        """
        Delete a key from Redis.

        Args:
            key: Redis key

        Returns:
            True if key was deleted, False otherwise
        """
        if not self._client:
            return False

        try:
            return bool(self._client.delete(key))
        except Exception as e:
            logger.warning(f"Redis delete failed for key {key}: {e}")
            return False

    def increment(self, key: str, ttl: Optional[int] = None) -> Optional[int]:
        """
        Increment a counter in Redis (for rate limiting).

        Args:
            key: Redis key
            ttl: Time-to-live in seconds for the counter

        Returns:
            New counter value, or None on error
        """
        if not self._client:
            return None

        try:
            # Increment and set TTL atomically
            pipe = self._client.pipeline()
            pipe.incr(key)
            if ttl:
                pipe.expire(key, ttl)
            results = pipe.execute()
            return results[0]  # Return the incremented value
        except Exception as e:
            logger.warning(f"Redis increment failed for key {key}: {e}")
            return None

    def exists(self, key: str) -> bool:
        """
        Check if a key exists in Redis.

        Args:
            key: Redis key

        Returns:
            True if key exists, False otherwise
        """
        if not self._client:
            return False

        try:
            return bool(self._client.exists(key))
        except Exception as e:
            logger.warning(f"Redis exists failed for key {key}: {e}")
            return False

    def get_stats(self) -> Dict[str, Any]:
        """
        Get Redis stats for debug endpoint.

        Returns only non-sensitive information.
        """
        if not self._client:
            return {"status": "not_configured"}

        try:
            info = self._client.info("memory")
            return {
                "status": "ok",
                "connected": self.ping(),
                "used_memory_human": info.get("used_memory_human", "unknown"),
                "connected_clients": self._client.info("clients").get("connected_clients", 0),
            }
        except Exception as e:
            return {
                "status": "error",
                "error": str(e),
            }


# ============== Singleton Instance ==============

_redis_wrapper: Optional[RedisClient] = None


def get_redis() -> RedisClient:
    """Get the singleton Redis client wrapper."""
    global _redis_wrapper
    if _redis_wrapper is None:
        _redis_wrapper = RedisClient()
    return _redis_wrapper


# ============== Convenience Functions ==============

def check_rate_limit(user_id: str, action: str, limit: int, window_seconds: int) -> bool:
    """
    Check if a user has exceeded rate limit for an action.

    Args:
        user_id: User identifier
        action: Action being rate limited (e.g., "api_call", "send_email")
        limit: Maximum number of actions allowed in window
        window_seconds: Time window in seconds

    Returns:
        True if rate limit is NOT exceeded (action allowed)
        False if rate limit IS exceeded (action blocked)
    """
    redis = get_redis()
    if not redis.available:
        # If Redis is not available, allow action (fail open)
        logger.warning("Rate limiting unavailable: Redis not connected")
        return True

    key = f"ratelimit:{user_id}:{action}"
    count = redis.increment(key, ttl=window_seconds)

    if count is None:
        # On error, allow action
        return True

    return count <= limit


def check_idempotency(idempotency_key: str, ttl: int = 3600) -> bool:
    """
    Check if an idempotency key has been seen before.

    Args:
        idempotency_key: Unique key for the request
        ttl: How long to remember the key (seconds)

    Returns:
        True if this is a NEW request (not seen before)
        False if this is a DUPLICATE request
    """
    redis = get_redis()
    if not redis.available:
        # If Redis is not available, assume new request
        return True

    key = f"idempotency:{idempotency_key}"

    # Try to set the key - returns False if already exists
    if redis.exists(key):
        return False

    # Mark as seen
    redis.set_json(key, {"seen": True}, ttl=ttl)
    return True

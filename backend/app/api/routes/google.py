"""
Google/Gmail-specific API routes.

These endpoints are for Gmail-specific operations. Currently wraps shared logic
but validates provider="gmail" for future specialization.
"""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.api.deps import get_db
from app.models.database import User, EmailProvider

router = APIRouter(prefix="/google", tags=["Google/Gmail"])


@router.get("/profile")
async def get_google_profile(
    user_id: str,
    db: AsyncSession = Depends(get_db)
):
    """Get Google user profile. Validates user is a Gmail provider."""
    from uuid import UUID

    result = await db.execute(
        select(User).where(User.id == UUID(user_id))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if user.provider != EmailProvider.GMAIL.value and user.provider != EmailProvider.GMAIL:
        raise HTTPException(
            status_code=400,
            detail="This endpoint is only for Gmail users"
        )

    return {
        "email_address": user.email_address,
        "provider": "gmail",
        "user_id": str(user.id)
    }

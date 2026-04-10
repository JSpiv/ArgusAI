"""
Microsoft Outlook-specific API routes.

These endpoints are for Outlook/Microsoft Graph-specific operations.
Validates provider="outlook" for all operations.
"""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.api.deps import get_db
from app.models.database import User, EmailProvider

router = APIRouter(prefix="/outlook", tags=["Microsoft Outlook"])


@router.get("/profile")
async def get_outlook_profile(
    user_id: str,
    db: AsyncSession = Depends(get_db)
):
    """Get Outlook user profile. Validates user is an Outlook provider."""
    from uuid import UUID

    result = await db.execute(
        select(User).where(User.id == UUID(user_id))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if user.provider != EmailProvider.OUTLOOK.value and user.provider != EmailProvider.OUTLOOK:
        raise HTTPException(
            status_code=400,
            detail="This endpoint is only for Outlook users"
        )

    return {
        "email_address": user.email_address,
        "provider": "outlook",
        "user_id": str(user.id)
    }


@router.post("/token/refresh")
async def refresh_outlook_token(
    user_id: str,
    refresh_token: str,
    db: AsyncSession = Depends(get_db)
):
    """
    Placeholder endpoint for refreshing Outlook access tokens.

    Note: In a full implementation, this would use the refresh_token
    to obtain a new access token from Microsoft's OAuth endpoint.
    The extension handles token refresh client-side via launchWebAuthFlow.
    """
    from uuid import UUID

    result = await db.execute(
        select(User).where(User.id == UUID(user_id))
    )
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if user.provider != EmailProvider.OUTLOOK.value and user.provider != EmailProvider.OUTLOOK:
        raise HTTPException(
            status_code=400,
            detail="This endpoint is only for Outlook users"
        )

    # Token refresh would happen here with Microsoft OAuth
    # For now, return a placeholder response
    return {
        "message": "Token refresh handled by extension via launchWebAuthFlow",
        "user_id": str(user.id)
    }

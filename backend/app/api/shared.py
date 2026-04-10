from fastapi import APIRouter, Depends, HTTPException, Body, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete
from typing import List, Optional
from uuid import UUID

from app.api.deps import get_db
from app.models.database import User, IgnoreRule, Contact, UserUsage
from app.schemas.requests import (
    SessionInitRequest,
    IgnoreRuleCreate,
    ContactCreate,
    ContactImportItem,
    AssistantHandleRequest,
    AssistantConfirmRequest,
    EmailSearchRequest,
)
from app.schemas.responses import (
    SessionInitResponse,
    IgnoreRuleResponse,
    ContactResponse,
    AssistantHandleResponse,
    AssistantConfirmResponse,
    UsageResponse,
)
from app.services.gemini_client import GeminiClient, UsageLimitExceeded
from app.config import MONTHLY_TOKEN_LIMIT

router = APIRouter()


# ============== Session Endpoints ==============

@router.post("/session/init", response_model=SessionInitResponse)
async def init_session(
    request: SessionInitRequest,
    db: AsyncSession = Depends(get_db)
):
    """Create or lookup user by email_address and provider."""
    # Check if user exists
    result = await db.execute(
        select(User).where(User.email_address == request.email_address)
    )
    user = result.scalar_one_or_none()

    if user:
        return SessionInitResponse(user_id=user.id, created=False)

    # Create new user
    # Convert lowercase string to enum (SQLAlchemy uses enum name, not value)
    provider_enum = EmailProvider[request.provider.upper()]
    user = User(email_address=request.email_address, provider=provider_enum)
    db.add(user)
    await db.flush()

    return SessionInitResponse(user_id=user.id, created=True)


# ============== Ignore Rules Endpoints ==============

@router.get("/ignore-rules", response_model=List[IgnoreRuleResponse])
async def list_ignore_rules(
    user_id: UUID,
    db: AsyncSession = Depends(get_db)
):
    """List ignore rules for a user."""
    result = await db.execute(
        select(IgnoreRule).where(IgnoreRule.user_id == user_id)
    )
    rules = result.scalars().all()
    return [IgnoreRuleResponse.model_validate(rule) for rule in rules]


@router.post("/ignore-rules", response_model=IgnoreRuleResponse)
async def create_ignore_rule(
    request: IgnoreRuleCreate,
    db: AsyncSession = Depends(get_db)
):
    """Add an ignore rule."""
    rule = IgnoreRule(
        user_id=request.user_id,
        type=request.type,
        value=request.value.lower(),
    )
    db.add(rule)
    await db.flush()

    return IgnoreRuleResponse.model_validate(rule)


@router.delete("/ignore-rules/{rule_id}")
async def delete_ignore_rule(
    rule_id: UUID,
    db: AsyncSession = Depends(get_db)
):
    """Delete an ignore rule."""
    result = await db.execute(
        delete(IgnoreRule).where(IgnoreRule.id == rule_id)
    )
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="Rule not found")

    return {"deleted": True}


# ============== Contacts Endpoints ==============

@router.get("/contacts", response_model=List[ContactResponse])
async def list_contacts(
    user_id: UUID,
    db: AsyncSession = Depends(get_db)
):
    """List contacts for a user."""
    result = await db.execute(
        select(Contact).where(Contact.user_id == user_id)
    )
    contacts = result.scalars().all()
    return [ContactResponse.model_validate(contact) for contact in contacts]


@router.post("/contacts", response_model=ContactResponse)
async def create_contact(
    request: ContactCreate,
    db: AsyncSession = Depends(get_db)
):
    """Add a contact."""
    contact = Contact(
        user_id=request.user_id,
        name=request.name,
        email=request.email.lower(),
    )
    db.add(contact)
    await db.flush()

    return ContactResponse.model_validate(contact)


@router.delete("/contacts/{contact_id}")
async def delete_contact(
    contact_id: UUID,
    db: AsyncSession = Depends(get_db)
):
    """Delete a contact."""
    result = await db.execute(
        delete(Contact).where(Contact.id == contact_id)
    )
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="Contact not found")

    return {"deleted": True}


@router.post("/contacts/import")
async def import_contacts(
    user_id: str = Query(...),
    contacts: List[ContactImportItem] = Body(...),
    db: AsyncSession = Depends(get_db)
):
    """Import multiple contacts."""
    import logging
    logger = logging.getLogger(__name__)

    logger.info(f"Import request received: user_id={user_id}, contacts_count={len(contacts) if contacts else 0}")

    # Check if user exists
    result = await db.execute(
        select(User).where(User.id == UUID(user_id))
    )
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="User not found")

    # Get existing contacts to avoid duplicates
    existing_result = await db.execute(
        select(Contact.email).where(Contact.user_id == UUID(user_id))
    )
    existing_emails = set(existing_result.scalars().all())

    added_count = 0
    skipped_count = 0
    for contact in contacts:
        try:
            email_lower = contact.email.lower()
            # Double-check email format (should already be validated by Pydantic, but be safe)
            if '@' not in email_lower or '.' not in email_lower.split('@')[1]:
                skipped_count += 1
                logger.warning(f"Skipping invalid email format: {email_lower}")
                continue

            if email_lower not in existing_emails:
                new_contact = Contact(
                    user_id=UUID(user_id),
                    name=contact.name,
                    email=email_lower,
                )
                db.add(new_contact)
                existing_emails.add(email_lower)
                added_count += 1
        except Exception as e:
            skipped_count += 1
            logger.warning(f"Skipping contact due to error: {e}")

    await db.commit()

    return {
        "message": f"Imported {added_count} contacts" + (f", skipped {skipped_count} invalid" if skipped_count > 0 else ""),
        "added": added_count,
        "skipped": skipped_count
    }



# ============== Assistant Endpoints ==============

@router.post("/assistant/handle", response_model=AssistantHandleResponse)
async def handle_assistant_prompt(
    request: AssistantHandleRequest,
    db: AsyncSession = Depends(get_db)
):
    """Process a user prompt with Gemini."""
    # Get user's contacts for name resolution
    contacts_result = await db.execute(
        select(Contact).where(Contact.user_id == request.user_id)
    )
    contacts = {c.name.lower(): c.email for c in contacts_result.scalars().all()}

    # Get ignore rules for context
    rules_result = await db.execute(
        select(IgnoreRule).where(IgnoreRule.user_id == request.user_id)
    )
    ignore_rules = [(r.type, r.value) for r in rules_result.scalars().all()]

    # Get user to verify existence and pass user_id
    user_result = await db.execute(select(User).where(User.id == request.user_id))
    user = user_result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    # Call Gemini (raises UsageLimitExceeded if over limit)
    client = GeminiClient()
    try:
        response = await client.handle_prompt(
            prompt=request.prompt_text,
            conversation_history=request.conversation_history or [],
            email_context=request.email_context,
            contacts=contacts,
            ignore_rules=ignore_rules,
            is_phase_one=request.is_phase_one,
            db=db,
            user_id=user.id,
        )
    except UsageLimitExceeded as e:
        raise HTTPException(status_code=429, detail=str(e))

    return response


@router.post("/assistant/confirm", response_model=AssistantConfirmResponse)
async def confirm_assistant_action(
    request: AssistantConfirmRequest,
    db: AsyncSession = Depends(get_db)
):
    """Approve or deny a pending action."""
    client = GeminiClient()
    response = await client.handle_confirmation(
        confirmation_token=request.confirmation_token,
        decision=request.decision,
    )

    return response


# ============== Usage Endpoint ==============

@router.get("/usage", response_model=UsageResponse)
async def get_usage(
    user_id: UUID,
    db: AsyncSession = Depends(get_db)
):
    """Get current month token usage for a user."""
    from datetime import datetime
    year_month = datetime.utcnow().strftime("%Y-%m")

    result = await db.execute(
        select(UserUsage).where(
            UserUsage.user_id == user_id,
            UserUsage.year_month == year_month,
        )
    )
    row = result.scalar_one_or_none()
    tokens_used = row.tokens_used if row else 0
    requests_made = row.requests_made if row else 0

    return UsageResponse(
        user_id=user_id,
        year_month=year_month,
        tokens_used=tokens_used,
        monthly_token_limit=MONTHLY_TOKEN_LIMIT,
        requests_made=requests_made,
        tokens_remaining=max(0, MONTHLY_TOKEN_LIMIT - tokens_used),
    )


# search emails

@router.post("/assistant/search-emails")
async def search_emails(
    request: EmailSearchRequest,  # We'll need to create this schema
    db: AsyncSession = Depends(get_db)
):
    """Search emails for a user."""
    # Get user's contacts for name resolution
    contacts_result = await db.execute(
        select(Contact).where(Contact.user_id == request.user_id)
    )
    contacts = {c.name.lower(): c.email for c in contacts_result.scalars().all()}

    # Resolve sender name to email if provided
    sender_email = request.sender_email
    if request.sender_name and not sender_email:
        sender_email = contacts.get(request.sender_name.lower())

    # This endpoint would need to call the email provider API
    # For now, return a response indicating search should be done client-side
    return {
        "message": "Search should be performed client-side with provider API",
        "sender_email": sender_email,
        "sender_name": request.sender_name
    }

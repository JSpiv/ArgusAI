from pydantic import BaseModel, ConfigDict
from typing import Optional, List, Any, Dict
from uuid import UUID
from datetime import datetime


class ContextNeeded(BaseModel):
    """Specifies what email context Gemini needs."""
    unread_emails: bool = False
    all_emails_today: bool = False
    search_emails: Optional[Dict[str, Any]] = None  # {sender_name, sender_email, time_range, max_results}
    specific_message_ids: Optional[List[str]] = None


class ContextRequest(BaseModel):
    """Gemini's request for email context (Phase 1 response)."""
    type: str = "context_request"
    context_needed: ContextNeeded
    message: Optional[str] = None  # Gemini's explanation of what it needs


class SessionInitResponse(BaseModel):
    """Response from session initialization."""
    user_id: UUID
    created: bool


class IgnoreRuleResponse(BaseModel):
    """Response for an ignore rule."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    type: str
    value: str
    created_at: datetime


class ContactResponse(BaseModel):
    """Response for a contact."""
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    name: str
    email: str
    created_at: datetime


class ProposedAction(BaseModel):
    """A proposed action from the assistant."""
    action_type: str
    action_data: dict
    requires_confirmation: bool = False
    description: str


class AssistantHandleResponse(BaseModel):
    """Response from assistant prompt handling."""
    assistant_text: str
    proposed_actions: List[ProposedAction] = []
    needs_confirmation: bool = False
    confirmation_token: Optional[str] = None
    context_request: Optional[ContextRequest] = None  # Phase 1: Gemini requests context


class ActionResult(BaseModel):
    """Result of an executed action."""
    action_type: str
    success: bool
    message: str
    data: Optional[dict] = None


class AssistantConfirmResponse(BaseModel):
    """Response from action confirmation."""
    assistant_text: str
    result_actions: List[ActionResult] = []


class UsageResponse(BaseModel):
    """Current month usage for a user."""
    user_id: UUID
    year_month: str
    tokens_used: int
    monthly_token_limit: int
    requests_made: int
    tokens_remaining: int



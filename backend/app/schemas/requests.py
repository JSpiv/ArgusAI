from pydantic import BaseModel, EmailStr, Field
from typing import Optional, List, Dict, Any, Literal
from uuid import UUID


class SessionInitRequest(BaseModel):
    """Request to initialize a session."""
    email_address: EmailStr
    provider: Literal["gmail", "outlook"] = "gmail"


class IgnoreRuleCreate(BaseModel):
    """Request to create an ignore rule."""
    user_id: UUID
    type: Literal["email", "domain"]
    value: str = Field(..., min_length=1, max_length=255)


class ContactCreate(BaseModel):
    """Request to create a contact."""
    user_id: UUID
    name: str = Field(..., min_length=1, max_length=255)
    email: EmailStr


class ContactImportItem(BaseModel):
    """Item for importing contacts (no user_id needed)."""
    name: str = Field(..., min_length=1, max_length=255)
    email: EmailStr


class EmailSummary(BaseModel):
    """Summary of an email for context."""
    message_id: str
    thread_id: str
    from_address: str
    subject: str
    snippet: str
    date: str


class EmailContext(BaseModel):
    """Email context provided by extension (provider-agnostic)."""
    emails: Optional[List[EmailSummary]] = None
    last_thread: Optional[Dict[str, Any]] = None
    current_email: Optional[EmailSummary] = None


class ConversationMessage(BaseModel):
    """A message in the conversation history."""
    role: Literal["user", "assistant"]
    content: str


class AssistantHandleRequest(BaseModel):
    """Request to handle an assistant prompt."""
    user_id: UUID
    prompt_text: str = Field(..., min_length=1, max_length=2000)
    conversation_history: Optional[List[ConversationMessage]] = None
    email_context: Optional[EmailContext] = None
    is_phase_one: bool = False  # True for Phase 1 (context discovery)


class AssistantConfirmRequest(BaseModel):
    """Request to confirm or deny a pending action."""
    user_id: UUID
    confirmation_token: str
    decision: Literal["approve", "deny"]


class EmailSearchRequest(BaseModel):
    user_id: UUID
    sender_name: Optional[str] = None
    sender_email: Optional[str] = None
    subject_keywords: Optional[str] = None
    max_results: int = 5

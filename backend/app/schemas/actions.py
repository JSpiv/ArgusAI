"""Action schemas for Gemini tool use."""

from pydantic import BaseModel
from typing import Optional, List, Literal


class ListUnreadEmailsAction(BaseModel):
    """Action to list unread emails."""
    max_results: int = 20


class GetEmailDetailsAction(BaseModel):
    """Action to get email details."""
    message_id: str
    thread_id: Optional[str] = None


class MarkAsReadAction(BaseModel):
    """Action to mark emails as read."""
    message_ids: Optional[List[str]] = None
    thread_ids: Optional[List[str]] = None


class CreateDraftEmailAction(BaseModel):
    """Action to create a draft email."""
    to: str
    subject: str
    body: str
    thread_id: Optional[str] = None


# -----------------------------------------------------------------------------
# SEND_DRAFT - DISABLED
# Sending emails is not permitted in this version.
# Users must manually send drafts from Gmail.
# -----------------------------------------------------------------------------
# class SendDraftAction(BaseModel):
#     """Action to send a draft email."""
#     draft_id: str


class AddIgnoreRuleAction(BaseModel):
    """Action to add an ignore rule."""
    type: Literal["email", "domain"]
    value: str


class ResolveContactAction(BaseModel):
    """Action to resolve a contact name to email."""
    name: str


# Mapping of action types to their schemas
ACTION_SCHEMAS = {
    "list_unread_emails": ListUnreadEmailsAction,
    "get_email_details": GetEmailDetailsAction,
    "mark_as_read": MarkAsReadAction,
    "create_draft_email": CreateDraftEmailAction,
    # "send_draft": SendDraftAction,  # DISABLED - no sending allowed
    "add_ignore_rule": AddIgnoreRuleAction,
    "resolve_contact": ResolveContactAction,
}

# Actions that require user confirmation before execution
CONFIRMATION_REQUIRED_ACTIONS = {
    # "send_draft",  # DISABLED - no sending allowed
    "create_draft_email",  # Confirmation before creating draft
}

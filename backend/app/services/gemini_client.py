"""Gemini API client for the email secretary assistant."""

import json
import secrets
import httpx
from datetime import datetime
from typing import Dict, List, Optional, Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings, MONTHLY_TOKEN_LIMIT
from app.schemas.responses import AssistantHandleResponse, AssistantConfirmResponse, ProposedAction, ActionResult, ContextRequest, ContextNeeded
from app.schemas.requests import ConversationMessage
from app.services.assistant_prompts import SYSTEM_PROMPT, GEMINI_TOOLS, get_context_prompt
from app.schemas.actions import CONFIRMATION_REQUIRED_ACTIONS
from app.models.database import UserUsage


class UsageLimitExceeded(Exception):
    """Raised when a user has exceeded their monthly token limit."""
    pass


class GeminiClient:
    """Client for interacting with Google Gemini API."""

    # Using the model specified by the user
    MODEL = "gemini-2.5-flash"

    # Base URL for Gemini
    BASE_URL = "https://aiplatform.googleapis.com/v1/publishers/google/models"

    # Limit conversation history
    MAX_HISTORY_MESSAGES = 10

    # In-memory storage for pending confirmations
    _pending_confirmations: Dict[str, Dict] = {}

    def __init__(self):
        # Use Gemini API key
        self.api_key = settings.gemini_api_key

    async def handle_prompt(
        self,
        prompt: str,
        conversation_history: List[ConversationMessage],
        email_context: Optional[Dict] = None,
        contacts: Optional[Dict[str, str]] = None,
        ignore_rules: Optional[List[tuple]] = None,
        is_phase_one: bool = False,  # True if this is Phase 1 (no context yet)
        db: Optional[AsyncSession] = None,
        user_id: Optional[UUID] = None,
    ) -> AssistantHandleResponse:
        """Handle a user prompt and return assistant response with proposed actions.

        Two-phase workflow:
        - Phase 1 (is_phase_one=True): Gemini analyzes prompt and requests context if needed
        - Phase 2 (is_phase_one=False): Gemini processes with provided context
        """

        # Build messages
        contents = []

        # Add history
        recent_history = conversation_history[-self.MAX_HISTORY_MESSAGES:] if conversation_history else []
        for msg in recent_history:
            if msg.content and msg.content.strip():
                role = "user" if msg.role == "user" else "model"
                contents.append({
                    "role": role,
                    "parts": [{"text": msg.content}]
                })

        # Build current prompt based on phase
        if is_phase_one:
            # Phase 1: No context - ask Gemini what it needs
            current_text = f"""User request: {prompt}

Analyze this request. If you need email data to answer, respond ONLY with JSON:
{{"type":"context_request","context_needed":{{"unread_emails":false,"all_emails_today":false,"search_emails":null}},"message":"reason"}}

Set the appropriate flags:

- unread_emails: true if you need unread emails
- all_emails_today: true if you need all today's emails
- search_emails: {{"sender_name":"...","sender_email":"...","time_range":{{"days_ago":N}},"max_results":N}} for searches

If you DON'T need email data (e.g., general questions, greetings), just answer directly."""
        else:
            # Phase 2: With context - process normally
            context_info = get_context_prompt(
                email_context.model_dump() if email_context and hasattr(email_context, 'model_dump') else email_context,
                contacts or {},
                ignore_rules or [],
            )
            current_text = prompt
            if context_info:
                current_text = f"{context_info}\n\n---\n\nUser request: {prompt}"
                # If emails are in context and user asked to see/show them, emphasize displaying
                email_data = email_context.model_dump() if email_context and hasattr(email_context, 'model_dump') else email_context
                emails = email_data.get("emails") if email_data else None
                if emails:
                    # Check if prompt asks to see/show/display emails
                    prompt_lower = prompt.lower()
                    if any(word in prompt_lower for word in ["show", "see", "display", "list", "find", "search"]):
                        current_text += "\n\n[IMPORTANT: The user asked to see emails. Display the emails from the context above clearly, listing sender, subject, and snippet for each.]"
            current_text += "\n\n[Remember: Be concise. Keep responses brief and actionable.]"

        contents.append({
            "role": "user",
            "parts": [{"text": current_text}]
        })

        # Prepare tools
        gemini_tools = self._convert_tools(GEMINI_TOOLS)

        # Prepare request payload
        payload = {
            "contents": contents,
            "systemInstruction": {
                "parts": [{"text": SYSTEM_PROMPT}]
            },
            "tools": [{"function_declarations": gemini_tools}],
            "generationConfig": {
                "temperature": 0,
                "maxOutputTokens": 7500,
            }
        }

        # Check usage limit before calling the API
        if db is not None and user_id is not None:
            await self._check_usage_limit(db, user_id)

        # Make API request
        url = f"{self.BASE_URL}/{self.MODEL}:generateContent?key={self.api_key}"

        async with httpx.AsyncClient() as client:
            try:
                response = await client.post(
                    url,
                    json=payload,
                    headers={"Content-Type": "application/json"},
                    timeout=30.0
                )

                if response.status_code != 200:
                    print(f"Gemini API Error: {response.text}")
                    return AssistantHandleResponse(
                        assistant_text=f"Error calling Gemini API: {response.status_code} - {response.text}",
                        proposed_actions=[],
                        needs_confirmation=False
                    )

                data = response.json()
            except Exception as e:
                print(f"Gemini Request Failed: {e}")
                return AssistantHandleResponse(
                    assistant_text=f"Error connecting to Gemini API: {str(e)}",
                    proposed_actions=[],
                    needs_confirmation=False
                )

        # Record token usage
        if db is not None and user_id is not None:
            usage_meta = data.get("usageMetadata", {})
            total_tokens = usage_meta.get("totalTokenCount", 0)
            if total_tokens > 0:
                await self._record_usage(db, user_id, total_tokens)

        # Process response
        assistant_text = ""
        proposed_actions = []
        needs_confirmation = False
        confirmation_token = None
        context_request = None

        # Parse Gemini response
        try:
            candidates = data.get("candidates", [])
            if candidates:
                content = candidates[0].get("content", {})
                parts = content.get("parts", [])

                for part in parts:
                    if "text" in part:
                        assistant_text += part["text"]

                    if "functionCall" in part:
                        fc = part["functionCall"]
                        tool_name = fc["name"]
                        tool_args = fc["args"]

                        action = self._process_tool_use(tool_name, tool_args, contacts or {})
                        if action:
                            proposed_actions.append(action)
                            if action.requires_confirmation:
                                needs_confirmation = True

        except Exception as e:
            print(f"Error parsing Gemini response: {e}")
            assistant_text += " [Error processing response]"

        # Check if this is a context request (Phase 1 response)
        if is_phase_one and assistant_text.strip():
            context_request = self._parse_context_request(assistant_text.strip())
            if context_request:
                # Return early with context request
                return AssistantHandleResponse(
                    assistant_text="",  # No text for context requests
                    proposed_actions=[],
                    needs_confirmation=False,
                    context_request=context_request,
                )

        # Generate confirmation token if needed
        if needs_confirmation:
            confirmation_token = secrets.token_urlsafe(32)
            self._pending_confirmations[confirmation_token] = {
                "actions": [a.model_dump() for a in proposed_actions],
                "context": email_context.model_dump() if email_context and hasattr(email_context, 'model_dump') else email_context,
            }

        # Ensure we have some text if actions were taken
        if not assistant_text.strip():
            if proposed_actions:
                action_descriptions = [a.description for a in proposed_actions]
                assistant_text = f"I have processed the following actions: {'; '.join(action_descriptions)}."
            else:
                assistant_text = "I'm sorry, I couldn't generate a response. Please try rephrasing your request."

        return AssistantHandleResponse(
            assistant_text=assistant_text,
            proposed_actions=proposed_actions,
            needs_confirmation=needs_confirmation,
            confirmation_token=confirmation_token,
        )

    def _convert_tools(self, tools: List[Dict]) -> List[Dict]:
        """Convert tool definitions to Gemini function declarations."""
        gemini_tools = []
        for tool in tools:
            # 'input_schema' maps to Gemini 'parameters'
            parameters = tool["input_schema"]

            gemini_tool = {
                "name": tool["name"],
                "description": tool["description"],
                "parameters": parameters
            }
            gemini_tools.append(gemini_tool)
        return gemini_tools

    def _process_tool_use(
        self,
        tool_name: str,
        tool_input: Dict,
        contacts: Dict[str, str],
    ) -> Optional[ProposedAction]:
        """Process a tool use from Gemini."""

        # Handle contact resolution inline
        if tool_name == "resolve_contact":
            name = tool_input.get("name", "").lower()
            email = contacts.get(name)
            if email:
                return ProposedAction(
                    action_type="contact_resolved",
                    action_data={"name": name, "email": email},
                    requires_confirmation=False,
                    description=f"Found email for {name}: {email}",
                )
            else:
                return ProposedAction(
                    action_type="contact_not_found",
                    action_data={"name": name},
                    requires_confirmation=False,
                    description=f"Could not find email for '{name}'. Please provide the email address.",
                )

        # Check if confirmation is required
        requires_confirmation = tool_name in CONFIRMATION_REQUIRED_ACTIONS

        # Generate description
        description = self._generate_action_description(tool_name, tool_input)

        return ProposedAction(
            action_type=tool_name,
            action_data=tool_input,
            requires_confirmation=requires_confirmation,
            description=description,
        )

    def _generate_action_description(self, tool_name: str, tool_input: dict) -> str:
        """Generate a human-readable description of an action."""
        descriptions = {
            "list_unread_emails": f"Fetch up to {tool_input.get('max_results', 20)} unread emails",
            "get_email_details": f"Get details for message {tool_input.get('message_id', '')}",
            "mark_as_read": f"Mark {len(tool_input.get('message_ids', []))} email(s) as read",
            "create_draft_email": f"Draft email to {tool_input.get('to', '')} with subject: {tool_input.get('subject', '')}",
            "send_draft": f"Send draft {tool_input.get('draft_id', '')}",
            "add_ignore_rule": f"Add {tool_input.get('type', '')} '{tool_input.get('value', '')}' to ignore list",
        }
        return descriptions.get(tool_name, f"Execute {tool_name}")

    def _parse_context_request(self, text: str) -> Optional[ContextRequest]:
        """Parse a context request from Gemini's response.

        Returns ContextRequest if the response is a valid context request JSON,
        otherwise returns None (meaning it's a regular text response).
        """
        # Try to extract JSON from the response
        text = text.strip()

        # Handle cases where Gemini might wrap JSON in markdown code blocks
        if text.startswith("```"):
            lines = text.split("\n")
            # Remove first and last lines (code block markers)
            json_lines = []
            in_block = False
            for line in lines:
                if line.startswith("```") and not in_block:
                    in_block = True
                    continue
                elif line.startswith("```") and in_block:
                    break
                elif in_block:
                    json_lines.append(line)
            text = "\n".join(json_lines).strip()

        # Only try to parse if it looks like JSON
        if not text.startswith("{"):
            return None

        try:
            parsed = json.loads(text)

            # Validate it's a context request
            if parsed.get("type") != "context_request":
                return None

            context_needed_data = parsed.get("context_needed", {})

            # Build ContextNeeded object
            context_needed = ContextNeeded(
                unread_emails=context_needed_data.get("unread_emails", False),
                all_emails_today=context_needed_data.get("all_emails_today", False),
                search_emails=context_needed_data.get("search_emails"),
                specific_message_ids=context_needed_data.get("specific_message_ids"),
            )

            return ContextRequest(
                type="context_request",
                context_needed=context_needed,
                message=parsed.get("message"),
            )
        except (json.JSONDecodeError, KeyError, TypeError) as e:
            print(f"Failed to parse context request: {e}")
            return None

    async def _check_usage_limit(self, db: AsyncSession, user_id: UUID) -> None:
        """Raise UsageLimitExceeded if user has hit their monthly token limit."""
        year_month = datetime.utcnow().strftime("%Y-%m")
        result = await db.execute(
            select(UserUsage).where(
                UserUsage.user_id == user_id,
                UserUsage.year_month == year_month,
            )
        )
        row = result.scalar_one_or_none()
        if row and row.tokens_used >= MONTHLY_TOKEN_LIMIT:
            raise UsageLimitExceeded(
                f"Monthly token limit reached ({row.tokens_used:,} / {MONTHLY_TOKEN_LIMIT:,}). "
                "Resets at the start of next month."
            )

    async def _record_usage(self, db: AsyncSession, user_id: UUID, tokens: int) -> None:
        """Upsert token usage for the current month."""
        year_month = datetime.utcnow().strftime("%Y-%m")
        result = await db.execute(
            select(UserUsage).where(
                UserUsage.user_id == user_id,
                UserUsage.year_month == year_month,
            )
        )
        row = result.scalar_one_or_none()
        if row:
            row.tokens_used += tokens
            row.requests_made += 1
            row.updated_at = datetime.utcnow()
        else:
            db.add(UserUsage(
                user_id=user_id,
                year_month=year_month,
                tokens_used=tokens,
                requests_made=1,
            ))
        await db.flush()

    async def handle_confirmation(
        self,
        confirmation_token: str,
        decision: str,
    ) -> AssistantConfirmResponse:
        """Handle user confirmation of pending actions."""
        pending = self._pending_confirmations.pop(confirmation_token, None)

        if not pending:
            return AssistantConfirmResponse(
                assistant_text="Sorry, that confirmation has expired or is invalid.",
                result_actions=[],
            )

        if decision == "deny":
            return AssistantConfirmResponse(
                assistant_text="Action cancelled. Is there anything else I can help you with?",
                result_actions=[
                    ActionResult(
                        action_type="cancelled",
                        success=True,
                        message="User cancelled the action",
                    )
                ],
            )

        actions = pending["actions"]

        return AssistantConfirmResponse(
            assistant_text="Great! I'll proceed with the action now.",
            result_actions=[
                ActionResult(
                    action_type=action["action_type"],
                    success=True,
                    message="Ready to execute",
                    data=action["action_data"],
                )
                for action in actions
            ],
        )

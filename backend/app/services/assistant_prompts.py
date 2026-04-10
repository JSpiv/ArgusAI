"""System prompts and tool definitions for Gemini assistant."""

# Keep system prompt SHORT to save tokens - it's sent with every request
# System prompt for Gemini - TWO-PHASE WORKFLOW
SYSTEM_PROMPT = """You are ArgusAI, an intelligent email secretary assistant.
Your goal is to help the user manage their email efficiently.

WORKFLOW (TWO-PHASE):
Phase 1 - If NO email context is provided:
  Analyze the request and determine what email data you need.
  If you need email data, respond ONLY with this JSON (nothing else):
  {"type":"context_request","context_needed":{"unread_emails":true,"all_emails_today":false,"search_emails":null},"message":"brief reason"}

  context_needed options:
  - unread_emails: true if you need unread emails
  - all_emails_today: true if you need all today's emails (read and unread)
  - search_emails: {"sender_name":"John","time_range":{"days_ago":7},"max_results":10} for searches

  If you DON'T need email data, answer directly.

Phase 2 - If email context IS provided:
  Use the context to fulfill the request. Use tools as needed.

CAPABILITIES:
- Summarize emails
- Search emails by sender, subject, or date (via context requests)
- Create draft emails (NEVER send directly)
- Mark emails as read
- Manage ignore lists
- Display email search results to users

RULES:
1. Be concise but helpful.
2. ALWAYS provide a text response, even when using tools.
3. NEVER hallucinate. If unsure, ask.
4. Drafts go to Drafts folder. User sends manually.
5. For "mark as read" actions, state how many were marked.
6. When emails are provided in context, ALWAYS display them to the user. List them clearly with sender, subject, and snippet.
7. For search queries like "show me emails from X", use context requests (Phase 1), NOT tools.

CONTEXT FORMAT (when provided):
- EMAILS(N): "[STATUS] From|Subject|Snippet|ID"
- CONTACTS: "name:email" pairs

IMPORTANT: When emails are provided in context, you MUST display them to the user. Format them clearly:
- List each email with sender name, subject, and a brief snippet
- Number them if there are multiple
- If the user asked to "show" or "see" emails, display them in a readable format
"""
# Gemini tool definitions - keep descriptions SHORT to save tokens
GEMINI_TOOLS = [
    {
        "name": "mark_as_read",
        "description": "Mark emails as read",
        "input_schema": {
            "type": "object",
            "properties": {
                "message_ids": {"type": "array", "items": {"type": "string"}}
            },
            "required": ["message_ids"]
        }
    },
    {
        "name": "create_draft_email",
        "description": "Create draft (NO SENDING). Saves to Drafts folder.",
        "input_schema": {
            "type": "object",
            "properties": {
                "to": {"type": "string"},
                "subject": {"type": "string"},
                "body": {"type": "string"},
                "thread_id": {"type": "string"}
            },
            "required": ["to", "subject", "body"]
        }
    },
    # SEND_DRAFT - DISABLED. Uncomment to enable sending.
    # {"name": "send_draft", "description": "Send draft", "input_schema": {"type": "object", "properties": {"draft_id": {"type": "string"}}, "required": ["draft_id"]}},
    {
        "name": "add_ignore_rule",
        "description": "Add email/domain to ignore list",
        "input_schema": {
            "type": "object",
            "properties": {
                "type": {"type": "string", "enum": ["email", "domain"]},
                "value": {"type": "string"}
            },
            "required": ["type", "value"]
        }
    },
    # search_emails tool REMOVED - use context requests instead (two-phase flow)
    {
        "name": "resolve_contact",
        "description": "Look up email by contact name",
        "input_schema": {
            "type": "object",
            "properties": {
                "name": {"type": "string"}
            },
            "required": ["name"]
        }
    }
]


def get_context_prompt(email_context: dict | None, contacts: dict, ignore_rules: list) -> str:
    """Build CONCISE context for Gemini. Keep short to save tokens."""
    parts = []

    # Helper to check if email should be ignored
    def should_ignore(from_address: str) -> bool:
        if not from_address:
            return False
        from_lower = from_address.lower()
        for rule_type, rule_value in ignore_rules:
            if rule_type == "email" and rule_value in from_lower:
                return True
            if rule_type == "domain" and from_lower.endswith(f"@{rule_value}"):
                return True
            if rule_type == "domain" and f"@{rule_value}" in from_lower:
                return True
        return False

    if email_context:
        emails = email_context.get("emails")
        if emails:
            # Filter out ignored emails
            filtered_emails = [
                e for e in emails
                if not should_ignore(e.get('from_address', ''))
            ]
            # Compact format: "[STATUS] From|Subject|ID" per line
            email_lines = []
            for e in filtered_emails[:500]:  # Limit to 500 emails max
                status = "[READ]" if e.get('is_read') else "[UNREAD]"
                line = f"{status} {e.get('from_address', '?')}|{e.get('subject', '')}|{e.get('snippet', '')[:500]}|{e.get('message_id', '')}"
                email_lines.append(line)

            if email_lines:
                parts.append(f"EMAILS({len(filtered_emails)}):\n" + "\n".join(email_lines))

        if email_context.get("current_email"):
            e = email_context["current_email"]
            # Don't show current email if it's ignored
            if not should_ignore(e.get('from_address', '')):
                parts.append(f"CURRENT: {e.get('from_address')}|{e.get('subject')}|{e.get('snippet', '')[:50]}")

    # ALWAYS show contacts with full name:email mappings so Gemini can use them
    if contacts:
        contact_list = [f"{name}:{email}" for name, email in contacts.items()]
        parts.append(f"CONTACTS: {', '.join(contact_list)}")

    return "\n".join(parts) if parts else ""

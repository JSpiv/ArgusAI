/**
 * Shared TypeScript types for the ArgusAI extension.
 */

// ============== Provider Types ==============

export type EmailProvider = 'gmail' | 'outlook';

// ============== API Types ==============

export interface SessionInitRequest {
  email_address: string;
  provider: EmailProvider;
}

export interface SessionInitResponse {
  user_id: string;
  created: boolean;
}

export interface IgnoreRule {
  id: string;
  user_id: string;
  type: 'email' | 'domain';
  value: string;
  created_at: string;
}

export interface Contact {
  id: string;
  user_id: string;
  name: string;
  email: string;
  created_at: string;
}

export interface EmailSummary {
  message_id: string;
  thread_id: string;
  from_address: string;
  subject: string;
  snippet: string;
  date: string;
  is_read: boolean;
}

export interface EmailContext {
  emails?: EmailSummary[];
  last_thread?: Record<string, unknown>;
  current_email?: EmailSummary;
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantHandleRequest {
  user_id: string;
  prompt_text: string;
  conversation_history?: ConversationMessage[];
  email_context?: EmailContext;
  is_phase_one?: boolean;  // True for Phase 1 (context discovery)
}

// ============== Context Request Types (Two-Phase Flow) ==============

export interface SearchEmailsParams {
  sender_name?: string;
  sender_email?: string;
  time_range?: { days_ago: number } | 'today' | 'yesterday' | 'week' | 'month';
  max_results?: number;
}

export interface ContextNeeded {
  unread_emails?: boolean;
  all_emails_today?: boolean;
  search_emails?: SearchEmailsParams | null;
  specific_message_ids?: string[];
}

export interface ContextRequest {
  type: 'context_request';
  context_needed: ContextNeeded;
  message?: string;  // Gemini's explanation of what it needs
}

export interface ProposedAction {
  action_type: string;
  action_data: Record<string, unknown>;
  requires_confirmation: boolean;
  description: string;
}

export interface AssistantHandleResponse {
  assistant_text: string;
  proposed_actions: ProposedAction[];
  needs_confirmation: boolean;
  confirmation_token?: string;
  context_request?: ContextRequest;  // Phase 1: Gemini requests context
}

export interface AssistantConfirmRequest {
  user_id: string;
  confirmation_token: string;
  decision: 'approve' | 'deny';
}

export interface ActionResult {
  action_type: string;
  success: boolean;
  message: string;
  data?: Record<string, unknown>;
}

export interface AssistantConfirmResponse {
  assistant_text: string;
  result_actions: ActionResult[];
}

// ============== Gmail API Types ==============

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  snippet: string;
  payload?: GmailMessagePayload;
  internalDate?: string;
}

export interface GmailMessagePayload {
  mimeType: string;
  headers: GmailHeader[];
  body?: GmailMessageBody;
  parts?: GmailMessagePart[];
}

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailMessageBody {
  size: number;
  data?: string;
}

export interface GmailMessagePart {
  mimeType: string;
  body?: GmailMessageBody;
  parts?: GmailMessagePart[];
}

export interface GmailListResponse {
  messages?: { id: string; threadId: string }[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

export interface GmailDraft {
  id: string;
  message: GmailMessage;
}

// ============== UI State Types ==============

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  actions?: ProposedAction[];
  confirmationToken?: string;
}

export interface AppState {
  userId: string | null;
  emailAddress: string | null;
  provider: EmailProvider | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  messages: ChatMessage[];
  ignoreRules: IgnoreRule[];
  contacts: Contact[];
}

// ============== Microsoft Graph API Types ==============

export interface OutlookMessage {
  id: string;
  conversationId: string;
  subject: string;
  bodyPreview: string;
  from: {
    emailAddress: {
      name: string;
      address: string;
    };
  };
  receivedDateTime: string;
  isRead: boolean;
}

export interface OutlookMessageListResponse {
  value: OutlookMessage[];
  '@odata.nextLink'?: string;
}

// ============== Auth Types ==============

export interface AuthState {
  provider: EmailProvider | null;
  accessToken: string | null;
  email: string | null;
  isAuthenticated: boolean;
}

// ============== Contacts API Types ==============

export interface PeopleConnection {
  resourceName: string;
  etag: string;
  names?: {
    displayName: string;
    givenName: string;
    familyName: string;
  }[];
  emailAddresses?: {
    value: string;
    type: string;
  }[];
}

export interface PeopleListResponse {
  connections?: PeopleConnection[];
  nextPageToken?: string;
  totalPeople?: number;
  totalItems?: number;
}

export interface OutlookContact {
  id: string;
  displayName: string;
  givenName: string;
  surname: string;
  emailAddresses: {
    name: string;
    address: string;
  }[];
}

export interface OutlookContactListResponse {
  value: OutlookContact[];
  '@odata.nextLink'?: string;
}

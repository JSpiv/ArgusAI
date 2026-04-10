/**
 * ArgusAI Side Panel - Main UI Logic
 * Supports both Gmail and Outlook email providers.
 */

import './styles.css';
import { GmailApiClient } from '../lib/gmail-api';
import { OutlookApiClient } from '../lib/outlook-client';
import { BackendApiClient } from '../lib/backend-api';
import type {
  ChatMessage,
  ConversationMessage,
  IgnoreRule,
  Contact,
  EmailSummary,
  EmailContext,
  ProposedAction,
  AssistantHandleResponse,
  EmailProvider,
  ContextRequest,
  ContextNeeded,
} from '../lib/types';

// ============== State ==============

interface AppState {
  userId: string | null;
  emailAddress: string | null;
  provider: EmailProvider | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  messages: ChatMessage[];
  conversationHistory: ConversationMessage[];
  ignoreRules: IgnoreRule[];
  contacts: Contact[];
  isLoading: boolean;
  lastAssistantMessage: string | null;
}

const state: AppState = {
  userId: null,
  emailAddress: null,
  provider: null,
  accessToken: null,
  isAuthenticated: false,
  messages: [],
  conversationHistory: [],
  ignoreRules: [],
  contacts: [],
  isLoading: false,
  lastAssistantMessage: null,
};

// ============== Clients ==============

let gmailClient: GmailApiClient | null = null;
let outlookClient: OutlookApiClient | null = null;
let backendClient: BackendApiClient | null = null;

// ============== DOM Elements ==============

type ThemeId = 'dark' | 'light' | 'sepia';

const elements = {
  authScreen: document.getElementById('authScreen')!,
  mainContent: document.getElementById('mainContent')!,
  signInGoogleBtn: document.getElementById('signInGoogleBtn') as HTMLButtonElement,
  signInMicrosoftBtn: document.getElementById('signInMicrosoftBtn') as HTMLButtonElement,
  signOutBtn: document.getElementById('signOutBtn') as HTMLButtonElement,
  userEmail: document.getElementById('userEmail')!,
  chatMessages: document.getElementById('chatMessages')!,
  promptInput: document.getElementById('promptInput') as HTMLTextAreaElement,
  sendBtn: document.getElementById('sendBtn') as HTMLButtonElement,
  loadingOverlay: document.getElementById('loadingOverlay')!,
  themeDark: document.getElementById('themeDark') as HTMLButtonElement,
  themeLight: document.getElementById('themeLight') as HTMLButtonElement,
  themeSepia: document.getElementById('themeSepia') as HTMLButtonElement,
};

// ============== Initialization ==============

async function init() {
  // Load and apply saved theme first (before paint)
  await loadAndApplyTheme();

  // Initialize backend client
  backendClient = await BackendApiClient.create();

  // Set up event listeners
  setupEventListeners();

  // Check for existing auth
  await checkAuth();
}

function setupEventListeners() {
  elements.signInGoogleBtn.addEventListener('click', () => handleProviderSignIn('gmail'));
  elements.signInMicrosoftBtn.addEventListener('click', () => handleProviderSignIn('outlook'));
  elements.signOutBtn.addEventListener('click', handleSignOut);
  elements.sendBtn.addEventListener('click', handleSend);

  // Theme picker
  elements.themeDark.addEventListener('click', () => setTheme('dark'));
  elements.themeLight.addEventListener('click', () => setTheme('light'));
  elements.themeSepia.addEventListener('click', () => setTheme('sepia'));

  // Auto-resize textarea
  elements.promptInput.addEventListener('input', () => {
    elements.promptInput.style.height = 'auto';
    elements.promptInput.style.height = `${Math.min(elements.promptInput.scrollHeight, 120)}px`;
  });

  // Send on Enter (Shift+Enter for newline)
  elements.promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });
}

// ============== Theme ==============

async function loadAndApplyTheme() {
  const result = await chrome.storage.local.get('theme');
  const theme = (result.theme as ThemeId) || 'dark';
  applyTheme(theme);
  updateThemeButtons(theme);
}

function applyTheme(theme: ThemeId) {
  document.documentElement.setAttribute('data-theme', theme);
}

function updateThemeButtons(theme: ThemeId) {
  [elements.themeDark, elements.themeLight, elements.themeSepia].forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.theme === theme);
  });
}

async function setTheme(theme: ThemeId) {
  applyTheme(theme);
  updateThemeButtons(theme);
  await chrome.storage.local.set({ theme });
}

// ============== Authentication ==============

async function checkAuth() {
  try {
    // Check current provider
    const providerResponse = await chrome.runtime.sendMessage({ type: 'GET_CURRENT_PROVIDER' });

    if (!providerResponse.success || !providerResponse.provider) {
      showAuthScreen();
      return;
    }

    state.provider = providerResponse.provider;

    // Try to get existing token based on provider
    if (state.provider === 'gmail') {
      const response = await chrome.runtime.sendMessage({
        type: 'GET_AUTH_TOKEN',
        interactive: false,
      });

      if (response.success && response.token) {
        await handleAuthSuccess(response.token, 'gmail');
      } else {
        showAuthScreen();
      }
    } else if (state.provider === 'outlook') {
      const response = await chrome.runtime.sendMessage({
        type: 'GET_MICROSOFT_AUTH_TOKEN',
        interactive: false,
      });

      if (response.success && response.token) {
        await handleAuthSuccess(response.token, 'outlook');
      } else {
        showAuthScreen();
      }
    } else {
      showAuthScreen();
    }
  } catch (error) {
    console.error('Auth check failed:', error);
    showAuthScreen();
  }
}

async function handleProviderSignIn(provider: EmailProvider) {
  setLoading(true);

  try {
    if (provider === 'gmail') {
      const response = await chrome.runtime.sendMessage({
        type: 'GET_AUTH_TOKEN',
        interactive: true,
      });

      if (response.success && response.token) {
        await handleAuthSuccess(response.token, 'gmail');
        // Force UI update
        showMainContent();
        setLoading(false);
        return;
      } else {
        throw new Error(response.error || 'Google authentication failed');
      }
    } else {
      const response = await chrome.runtime.sendMessage({
        type: 'GET_MICROSOFT_AUTH_TOKEN',
        interactive: true,
      });

      if (response.success && response.token) {
        await handleAuthSuccess(response.token, 'outlook');
        // Force UI update
        showMainContent();
        setLoading(false);
        return;
      } else {
        throw new Error(response?.error || 'Microsoft authentication failed');
      }
    }
  } catch (error) {
    console.error('Sign in failed:', error);
    showAuthScreen();
    setLoading(false);
    const errorMsg = error instanceof Error ? error.message : 'Authentication failed';
    if (errorMsg.includes('2-step') || errorMsg.includes('verification')) {
      alert('Please complete 2-step verification in the popup, then try signing in again.');
    } else {
      addSystemMessage(`Sign in failed: ${errorMsg}`);
    }
  }
}

async function handleAuthSuccess(token: string, provider: EmailProvider) {
  state.accessToken = token;
  state.provider = provider;

  try {
    let emailAddress: string;

    if (provider === 'gmail') {
      gmailClient = new GmailApiClient(token);
      const profile = await gmailClient.getProfile();
      emailAddress = profile.emailAddress;
    } else {
      outlookClient = new OutlookApiClient(token);
      const profile = await outlookClient.getProfile();
      emailAddress = profile.emailAddress;
    }

    state.emailAddress = emailAddress;

    // Set provider
    await chrome.runtime.sendMessage({ type: 'SET_CURRENT_PROVIDER', provider });

    // Initialize session with backend
    if (backendClient) {
      const session = await backendClient.initSession(emailAddress, provider);
      state.userId = session.user_id;

      // Load ignore rules and contacts
      state.ignoreRules = await backendClient.listIgnoreRules(session.user_id);
      state.contacts = await backendClient.listContacts(session.user_id);
    }

    state.isAuthenticated = true;
    showMainContent();
  } catch (error) {
    console.error('Session init failed:', error);
    addSystemMessage('Failed to initialize session. Please try again.');
    showAuthScreen();
  }
}
async function refreshEmailClient(): Promise<void>{
  if (!state.provider) return;

  try {
    if (state.provider === 'gmail') {
      const tokenResponse = await chrome.runtime.sendMessage({
        type: 'GET_AUTH_TOKEN',
        interactive: false,
      });
      if (tokenResponse.success && tokenResponse.token) {
        gmailClient = new GmailApiClient(tokenResponse.token);
        state.accessToken = tokenResponse.token;
        console.log('Gmail client refreshed');
      }
    } else if (state.provider === 'outlook') {
      const tokenResponse = await chrome.runtime.sendMessage({
        type: 'GET_MICROSOFT_AUTH_TOKEN',
        interactive: false,
      });
      if (tokenResponse.success && tokenResponse.token) {
        outlookClient = new OutlookApiClient(tokenResponse.token);
        state.accessToken = tokenResponse.token;
        console.log('Outlook client refreshed');
      }
    }
  } catch (error) {
    console.error('Failed to refresh email client:', error);
  }
}
interface ParsedIntent {
  type: 'mark_all_read' | 'summarize_unread' | 'mark_specific_read' | 'search' | 'general';
  messageIds?: string[];
  emails?: EmailSummary[];
  senderName?: string;
}

function parseUserIntent(prompt: string, emailContext?: { emails?: EmailSummary[] }): ParsedIntent {
  const lowerPrompt = prompt.toLowerCase().trim();

  if (/mark\s+(all|these|them|everything|the\s+above)\s+(as\s+)?read/i.test(prompt)) {
    const unreadIds = emailContext?.emails
      ?.filter(e => !e.is_read)
      .map(e => e.message_id) || [];
    return {
      type: 'mark_all_read',
      messageIds: unreadIds,
    };
  }

  if (/summar(ize|y|ies)\s+(unread\s+)?(email|emails|mail|messages)/i.test(prompt) ||
      /(unread\s+)?(email|emails|mail|messages)\s+summar(ize|y|ies)/i.test(prompt) ||
      /what\s+(are|is)\s+my\s+unread\s+(email|emails)/i.test(prompt)) {
    const unreadEmails = emailContext?.emails?.filter(e => !e.is_read) || [];
    return {
      type: 'summarize_unread',
      emails: unreadEmails,
    };
  }

  if (/mark\s+(the\s+)?(last|first|this|that|email|message)/i.test(prompt) && /read/i.test(prompt)) {
    return {
      type: 'mark_specific_read',
    };
  }

  if (isSearchQuery(prompt)) {
    const senderName = extractSenderFromQuery(prompt);
    return {
      type: 'search',
      senderName: senderName || undefined, // Convert null to undefined
    };
  }

  return {
    type: 'general',
  };
}


/**
 * Handle "mark all as read" directly.
 */
async function handleMarkAllRead(messageIds: string[], originalPrompt: string) {
  // Ensure email client is available
  if (!gmailClient && !outlookClient) {
    await refreshEmailClient();
  }

  if (!gmailClient && !outlookClient) {
    addSystemMessage('Error: Email client not available. Please sign in again.');
    return;
  }

  try {
    if (state.provider === 'gmail' && gmailClient) {
      await gmailClient.markMultipleAsRead(messageIds);
    } else if (state.provider === 'outlook' && outlookClient) {
      await outlookClient.markMultipleAsRead(messageIds);
    }
    addMessage('assistant', `I've marked ${messageIds.length} email(s) as read.`);
    state.conversationHistory.push({ role: 'user', content: originalPrompt });
    state.conversationHistory.push({
      role: 'assistant',
      content: `I've marked ${messageIds.length} email(s) as read.`
    });
  } catch (error) {
    console.error('Failed to mark all as read:', error);
    addSystemMessage(`Failed to mark emails as read: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

/**
 * Handle "summarize unread emails" - send only unread emails to Gemini.
 */
async function handleSummarizeUnread(unreadEmails: EmailSummary[], originalPrompt: string) {

  if (!backendClient || !state.userId) {
    addSystemMessage('Error: Not connected. Please sign in again.');
    return;
  }
  // Create filtered context with only unread emails
  const filteredContext = {
    emails: unreadEmails,
  };

  // Send to backend with clear instruction
  // Send to backend with clear instruction
  const response = await backendClient.handlePrompt({
    user_id: state.userId,
    prompt_text: 'Please summarize these unread emails. Provide a concise summary of each email.',
    conversation_history: state.conversationHistory,
    email_context: filteredContext,
  });


  // Update conversation history
  state.conversationHistory.push({ role: 'user', content: originalPrompt });
  state.conversationHistory.push({ role: 'assistant', content: response.assistant_text });

  // Keep history manageable
  if (state.conversationHistory.length > 20) {
    state.conversationHistory = state.conversationHistory.slice(-20);
  }

  // Display response
  await displayAssistantResponse(response);
}

async function handleSignOut() {
  try {
    if (state.provider === 'gmail') {
      await chrome.runtime.sendMessage({ type: 'REVOKE_AUTH_TOKEN' });
    } else if (state.provider === 'outlook') {
      await chrome.runtime.sendMessage({ type: 'REVOKE_MICROSOFT_AUTH_TOKEN' });
    }
  } catch (error) {
    console.error('Sign out error:', error);
  }

  // Reset state
  state.userId = null;
  state.emailAddress = null;
  state.provider = null;
  state.accessToken = null;
  state.isAuthenticated = false;
  state.messages = [];
  state.conversationHistory = [];
  state.ignoreRules = [];
  state.contacts = [];
  gmailClient = null;
  outlookClient = null;

  showAuthScreen();

  // Clear header email
  elements.userEmail.textContent = '';
}

// ============== UI State ==============

function showAuthScreen() {
  elements.authScreen.classList.remove('hidden');
  elements.mainContent.classList.add('hidden');
}

function showMainContent() {
  elements.authScreen.classList.add('hidden');
  elements.mainContent.classList.remove('hidden');
  const providerLabel = state.provider === 'outlook' ? ' (Outlook)' : ' (Gmail)';
  elements.userEmail.textContent = (state.emailAddress || '') + providerLabel;
}

function setLoading(loading: boolean) {
  state.isLoading = loading;
  elements.loadingOverlay.classList.toggle('hidden', !loading);
  elements.sendBtn.disabled = loading;
  elements.promptInput.disabled = loading;
}

// ============== Chat Handling ==============

async function handleSend() {
  const prompt = elements.promptInput.value.trim();
  if (!prompt || state.isLoading) return;

  // Clear input
  elements.promptInput.value = '';
  elements.promptInput.style.height = 'auto';

  // Add user message to UI
  addMessage('user', prompt);

  // Process the prompt
  await processPrompt(prompt);
}

async function processPrompt(prompt: string) {
  if (!backendClient || !state.userId) {
    addSystemMessage('Not connected. Please sign in again.');
    return;
  }

  setLoading(true);

  try {
    // ================== TWO-PHASE FLOW ==================
    // Phase 1: Send prompt to Gemini WITHOUT context
    // Gemini decides if it needs email context
    console.log('Phase 1: Sending prompt to Gemini for analysis...');

    const phase1Response = await backendClient.handlePrompt({
      user_id: state.userId,
      prompt_text: prompt,
      conversation_history: state.conversationHistory,
      email_context: undefined,  // No context in Phase 1
      is_phase_one: true,
    });

    // Check if Gemini requested context (from response or parse from assistant_text as fallback)
    const contextRequest =
      phase1Response.context_request ?? tryParseContextRequest(phase1Response.assistant_text);

    if (contextRequest) {
      console.log('Phase 1: Gemini requested context:', contextRequest);

      // Refresh email client if needed
      if (!gmailClient && !outlookClient && state.provider) {
        await refreshEmailClient();
      }

      // Fetch the requested context
      const emailContext = await fetchRequestedContext(contextRequest);

      if (!emailContext) {
        addSystemMessage('Could not fetch requested email context. Please try again.');
        return;
      }

      console.log(`Phase 2: Sending prompt with ${emailContext.emails?.length ?? 0} emails...`);

      // Phase 2: Send prompt WITH context
      const phase2Response = await backendClient.handlePrompt({
        user_id: state.userId,
        prompt_text: prompt,
        conversation_history: state.conversationHistory,
        email_context: emailContext,
        is_phase_one: false,
      });

      // Update conversation history
      state.conversationHistory.push({ role: 'user', content: prompt });
      state.conversationHistory.push({ role: 'assistant', content: phase2Response.assistant_text });

      // Keep history manageable
      if (state.conversationHistory.length > 20) {
        state.conversationHistory = state.conversationHistory.slice(-20);
      }

      // Display Phase 2 response
      await displayAssistantResponse(phase2Response);
    } else {
      // No context needed - Gemini answered directly in Phase 1
      console.log('Phase 1: No context needed, using direct response');

      // Update conversation history
      state.conversationHistory.push({ role: 'user', content: prompt });
      state.conversationHistory.push({ role: 'assistant', content: phase1Response.assistant_text });

      // Keep history manageable
      if (state.conversationHistory.length > 20) {
        state.conversationHistory = state.conversationHistory.slice(-20);
      }

      // Display Phase 1 response
      await displayAssistantResponse(phase1Response);
    }
  } catch (error) {
    console.error('Prompt processing failed:', error);
    addSystemMessage(`Error: ${error instanceof Error ? error.message : 'Unknown error'}`);
  } finally {
    setLoading(false);
  }
}

/**
 * Try to parse a context request from raw text (fallback when backend doesn't return it).
 */
function tryParseContextRequest(text: string): ContextRequest | null {
  const t = text?.trim();
  if (!t || !t.startsWith('{')) return null;
  let jsonStr = t;
  if (t.startsWith('```')) {
    const lines = t.split('\n');
    const jsonLines: string[] = [];
    let inBlock = false;
    for (const line of lines) {
      if (line.startsWith('```') && !inBlock) {
        inBlock = true;
        continue;
      }
      if (line.startsWith('```') && inBlock) break;
      if (inBlock) jsonLines.push(line);
    }
    jsonStr = jsonLines.join('\n').trim();
  }
  try {
    const parsed = JSON.parse(jsonStr);
    if (parsed?.type !== 'context_request' || !parsed?.context_needed) return null;
    const cn = parsed.context_needed;
    return {
      type: 'context_request',
      context_needed: {
        unread_emails: !!cn.unread_emails,
        all_emails_today: !!cn.all_emails_today,
        search_emails: cn.search_emails ?? null,
        specific_message_ids: cn.specific_message_ids ?? undefined,
      },
      message: parsed.message,
    };
  } catch {
    return null;
  }
}

/**
 * Fetch email context based on Gemini's context request (Phase 1 response).
 */
async function fetchRequestedContext(request: ContextRequest): Promise<EmailContext | undefined> {
  const { context_needed } = request;

  console.log('Fetching requested context:', context_needed);

  // Ensure we have an email client
  if (!gmailClient && !outlookClient) {
    console.warn('No email client available');
    return undefined;
  }

  try {
    // Handle unread emails request
    if (context_needed.unread_emails) {
      console.log('Fetching unread emails...');
      const context = await fetchEmailContext();
      const unreadOnly = context?.emails?.filter(e => !e.is_read) || [];
      return { emails: unreadOnly };
    }

    // Handle all emails today request
    if (context_needed.all_emails_today) {
      console.log('Fetching all emails today...');
      return await fetchEmailContext();
    }

    // Handle search emails request
    if (context_needed.search_emails) {
      const searchParams = context_needed.search_emails;
      console.log('Searching emails with params:', searchParams);

      let results: EmailSummary[] = [];

      if (state.provider === 'gmail' && gmailClient) {
        if (searchParams.sender_name) {
          const response = await gmailClient.searchEmailsBySenderName(
            searchParams.sender_name,
            searchParams.max_results || 10
          );
          results = await convertGmailSearchResults(response, gmailClient);
        } else if (searchParams.sender_email) {
          const response = await gmailClient.searchEmailsBySender(
            searchParams.sender_email,
            searchParams.max_results || 10
          );
          results = await convertGmailSearchResults(response, gmailClient);
        } else {
          // General search - build query
          let query = '';
          if (searchParams.time_range) {
            if (typeof searchParams.time_range === 'object' && 'days_ago' in searchParams.time_range) {
              query = `newer_than:${searchParams.time_range.days_ago}d`;
            } else if (searchParams.time_range === 'today') {
              query = 'newer_than:1d';
            } else if (searchParams.time_range === 'week') {
              query = 'newer_than:7d';
            } else if (searchParams.time_range === 'month') {
              query = 'newer_than:30d';
            }
          }
          const response = await gmailClient.searchEmails(query, searchParams.max_results || 10);
          results = await convertGmailSearchResults(response, gmailClient);
        }
      } else if (state.provider === 'outlook' && outlookClient) {
        if (searchParams.sender_name) {
          const response = await outlookClient.searchEmailsBySenderName(
            searchParams.sender_name,
            searchParams.max_results || 10
          );
          results = convertOutlookMessages(response.value);
        } else if (searchParams.sender_email) {
          const response = await outlookClient.searchEmailsBySender(
            searchParams.sender_email,
            searchParams.max_results || 10
          );
          results = convertOutlookMessages(response.value);
        } else {
          // General search with time filter
          let filter = '';
          if (searchParams.time_range) {
            const now = new Date();
            let daysBack = 1;
            if (typeof searchParams.time_range === 'object' && 'days_ago' in searchParams.time_range) {
              daysBack = searchParams.time_range.days_ago;
            } else if (searchParams.time_range === 'week') {
              daysBack = 7;
            } else if (searchParams.time_range === 'month') {
              daysBack = 30;
            }
            const startDate = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
            filter = `receivedDateTime ge ${startDate.toISOString()}`;
          }
          const response = await outlookClient.searchEmails(filter, undefined, searchParams.max_results || 10);
          results = convertOutlookMessages(response.value);
        }
      }

      return { emails: results };
    }

    // Default: fetch all today's emails
    return await fetchEmailContext();
  } catch (error) {
    console.error('Failed to fetch requested context:', error);
    return undefined;
  }
}

/**
 * Convert Gmail search results to EmailSummary format.
 */
async function convertGmailSearchResults(
  response: { messages?: { id: string; threadId: string }[] },
  client: GmailApiClient
): Promise<EmailSummary[]> {
  if (!response.messages?.length) return [];

  const results: EmailSummary[] = [];

  // Fetch details for each message (limit to avoid rate limits)
  const messagesToFetch = response.messages.slice(0, 20);

  for (const msg of messagesToFetch) {
    try {
      const details = await client.getMessage(msg.id);
      const headers = details.payload?.headers || [];
      const fromHeader = headers.find((h: { name: string; value: string }) => h.name.toLowerCase() === 'from');
      const subjectHeader = headers.find((h: { name: string; value: string }) => h.name.toLowerCase() === 'subject');
      const dateHeader = headers.find((h: { name: string; value: string }) => h.name.toLowerCase() === 'date');

      results.push({
        message_id: details.id,
        thread_id: details.threadId,
        from_address: fromHeader?.value || 'Unknown',
        subject: subjectHeader?.value || '(No Subject)',
        snippet: details.snippet || '',
        date: dateHeader?.value || new Date().toISOString(),
        is_read: !details.labelIds?.includes('UNREAD'),
      });
    } catch (error) {
      console.warn(`Failed to fetch message ${msg.id}:`, error);
    }
  }

  return results;
}

/**
 * Convert Outlook messages to EmailSummary format.
 */
function convertOutlookMessages(messages: Array<{
  id: string;
  conversationId: string;
  subject: string;
  bodyPreview: string;
  from: { emailAddress: { name: string; address: string } };
  receivedDateTime: string;
  isRead: boolean;
}>): EmailSummary[] {
  return messages.map(msg => ({
    message_id: msg.id,
    thread_id: msg.conversationId,
    from_address: msg.from?.emailAddress?.address || 'Unknown',
    subject: msg.subject || '(No Subject)',
    snippet: msg.bodyPreview || '',
    date: msg.receivedDateTime,
    is_read: msg.isRead,
  }));
}

function promptNeedsEmailContext(prompt: string): boolean {
  const contextKeywords = [
    'unread',
    'email',
    'inbox',
    'summary',
    'summarize',
    'today',
    'recent',
    'last',
    'reply',
    'respond',
    'show me',
    'conversations',
    'messages from',
    'find',
    'search',
  ];
  const lowerPrompt = prompt.toLowerCase();
  return contextKeywords.some((keyword) => lowerPrompt.includes(keyword));
}

/**
 * Check if the prompt is a search query.
 */
function isSearchQuery(prompt: string): boolean {
  const searchPatterns = [
    /show me (recent )?conversations? (with|from) (.+)/i,
    /show me messages? (from|with) (.+)/i,
    /find (emails?|messages?) (from|with) (.+)/i,
    /search for (emails?|messages?) (from|with) (.+)/i,
  ];
  return searchPatterns.some(pattern => pattern.test(prompt));
}

/**
 * Extract sender name from a search query.
 */
function extractSenderFromQuery(prompt: string): string | null {
  const patterns = [
    /(?:show me|find|search for).*?(?:conversations?|messages?|emails?).*?(?:with|from)\s+([^\s]+(?:\s+[^\s]+)?)/i,
    /(?:show me|find|search for).*?(?:conversations?|messages?|emails?).*?(?:with|from)\s+"([^"]+)"/i,
  ];

  for (const pattern of patterns) {
    const match = prompt.match(pattern);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return null;
}

async function fetchEmailContext(): Promise<{ emails: EmailSummary[] } | undefined> {
  try {
    if (state.provider === 'gmail' && gmailClient) {
      return await fetchGmailContext();
    } else if (state.provider === 'outlook' && outlookClient) {
      return await fetchOutlookContext();
    }
    return undefined;
  } catch (error) {
    console.error('Failed to fetch email context:', error);
    return undefined;
  }
}

async function fetchGmailContext(): Promise<{ emails: EmailSummary[] } | undefined> {
  if (!gmailClient) return undefined;

  try {
    // Get emails from today (read and unread)
    const listResponse = await gmailClient.listEmailsToday(500);

    if (!listResponse.messages?.length) {
      return { emails: [] };
    }

    // Fetch full messages
    const messageIds = listResponse.messages.map((m: { id: string }) => m.id);
    const messages = await gmailClient.getMessages(messageIds);

    // Filter by ignore rules and convert to summaries
    const summaries: EmailSummary[] = [];

    for (const message of messages) {
      if (!gmailClient.shouldIgnore(message, state.ignoreRules)) {
        const summary = gmailClient.toEmailSummary(message);
        // Redact quoted content from snippet
        summary.snippet = gmailClient.redactQuotedContent(summary.snippet);
        summaries.push(summary);
      }
    }

    return { emails: summaries };
  } catch (error) {
    console.error('Failed to fetch Gmail context:', error);
    return undefined;
  }
}

async function fetchOutlookContext(): Promise<{ emails: EmailSummary[] } | undefined> {
  if (!outlookClient) return undefined;

  try {
    // Get emails from today (read and unread)
    const listResponse = await outlookClient.listEmailsToday(500);

    if (!listResponse.value?.length) {
      return { emails: [] };
    }

    // Filter by ignore rules and convert to summaries
    const summaries: EmailSummary[] = [];

    for (const message of listResponse.value) {
      if (!outlookClient.shouldIgnore(message, state.ignoreRules)) {
        const summary = outlookClient.toEmailSummary(message);
        // Redact quoted content from snippet
        summary.snippet = outlookClient.redactQuotedContent(summary.snippet);
        summaries.push(summary);
      }
    }

    return { emails: summaries };
  } catch (error) {
    console.error('Failed to fetch Outlook context:', error);
    return undefined;
  }
}

/**
 * Handle email search queries.
 */
async function handleEmailSearch(senderName: string, originalPrompt: string) {
  try {
    if (!gmailClient && !outlookClient) {
      addSystemMessage('Not authenticated with email provider.');
      return;
    }

    // Resolve sender name to email using contacts
    let senderEmail: string | null = null;
    if (state.contacts && state.contacts.length > 0) {
      const contact = state.contacts.find(
        c => c.name.toLowerCase().includes(senderName.toLowerCase()) ||
             senderName.toLowerCase().includes(c.name.toLowerCase())
      );
      if (contact) {
        senderEmail = contact.email;
      }
    }

    // Perform search
    let searchResults: EmailSummary[] = [];

    if (state.provider === 'gmail' && gmailClient) {
      const client = gmailClient; // Capture for TypeScript narrowing
      const listResponse = senderEmail
        ? await client.searchEmailsBySender(senderEmail, 50)
        : await client.searchEmailsBySenderName(senderName, 50);

      if (listResponse.messages?.length) {
        const messageIds = listResponse.messages.slice(0, 5).map(m => m.id);
        const messages = await client.getMessages(messageIds);
        searchResults = messages.map(m => {
          const summary = client.toEmailSummary(m);
          summary.snippet = client.redactQuotedContent(summary.snippet);
          return summary;
        });
      }
    } else if (state.provider === 'outlook' && outlookClient) {
      const client = outlookClient; // Capture for TypeScript narrowing
      const response = senderEmail
        ? await client.searchEmailsBySender(senderEmail, 50)
        : await client.searchEmailsBySenderName(senderName, 50);

      if (response.value?.length) {
        searchResults = response.value.slice(0, 5).map(m => {
          const summary = client.toEmailSummary(m);
          summary.snippet = client.redactQuotedContent(summary.snippet);
          return summary;
        });
      }
    }

    // Display results
    if (searchResults.length === 0) {
      const resolvedName = senderEmail ? `${senderName} (${senderEmail})` : senderName;
      addMessage('assistant', `I couldn't find any emails from ${resolvedName}.`);
      state.conversationHistory.push({ role: 'user', content: originalPrompt });
      state.conversationHistory.push({
        role: 'assistant',
        content: `I couldn't find any emails from ${resolvedName}.`
      });
      return;
    }

    // Format and display top 5 results
    const resultsText = searchResults
      .slice(0, 5)
      .map((email, idx) => {
        const date = new Date(email.date).toLocaleDateString();
        const status = email.is_read ? 'READ' : 'UNREAD';
        const snippet = email.snippet.length > 100
          ? email.snippet.substring(0, 100) + '...'
          : email.snippet;
        return `${idx + 1}. [${status}] From: ${email.from_address}\n   Subject: ${email.subject}\n   Date: ${date}\n   ${snippet}`;
      })
      .join('\n\n');

    const resolvedName = senderEmail ? `${senderName} (${senderEmail})` : senderName;
    const message = `Found ${searchResults.length} email(s) from ${resolvedName}. Here are the top 5:\n\n${resultsText}`;

    addMessage('assistant', message);

    // Add to conversation history
    state.conversationHistory.push({ role: 'user', content: originalPrompt });
    state.conversationHistory.push({
      role: 'assistant',
      content: `Found ${searchResults.length} email(s) from ${resolvedName}. Here are the top 5 results.`
    });

  } catch (error) {
    console.error('Email search failed:', error);
    addSystemMessage(`Search failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    state.conversationHistory.push({ role: 'user', content: originalPrompt });
    state.conversationHistory.push({
      role: 'assistant',
      content: `Search failed: ${error instanceof Error ? error.message : 'Unknown error'}`
    });
  }
}

async function displayAssistantResponse(response: AssistantHandleResponse) {
  state.lastAssistantMessage = response.assistant_text;

  // Create message element
  const messageId = `msg-${Date.now()}`;
  const messageHtml = createAssistantMessageHtml(
    messageId,
    response.assistant_text,
    response.proposed_actions,
    response.needs_confirmation,
    response.confirmation_token
  );

  // Add to chat
  elements.chatMessages.insertAdjacentHTML('beforeend', messageHtml);
  scrollToBottom();

  // Set up action buttons if needed
  if (response.needs_confirmation && response.confirmation_token) {
    setupConfirmationButtons(messageId, response.confirmation_token, response.proposed_actions);
  }

  // Execute non-confirmation actions
  for (const action of response.proposed_actions) {
    if (!action.requires_confirmation) {
      await executeAction(action);
    }
  }
}

function createAssistantMessageHtml(
  messageId: string,
  text: string,
  actions: ProposedAction[],
  needsConfirmation: boolean,
  confirmationToken?: string
): string {
  let actionsHtml = '';

  // Show draft preview if there's a create_draft_email action
  const draftAction = actions.find((a) => a.action_type === 'create_draft_email');
  if (draftAction) {
    const data = draftAction.action_data as { to: string; subject: string; body: string };
    actionsHtml += `
      <div class="draft-preview">
        <div class="field"><span class="label">To:</span> <span class="value">${escapeHtml(data.to)}</span></div>
        <div class="field"><span class="label">Subject:</span> <span class="value">${escapeHtml(data.subject)}</span></div>
        <div class="body">${escapeHtml(data.body)}</div>
      </div>
    `;
  }

  // Show confirmation buttons (for saving drafts - NO SENDING)
  if (needsConfirmation && confirmationToken) {
    actionsHtml += `
      <div class="action-buttons" data-message-id="${messageId}">
        <button class="btn btn-approve" data-action="approve">Save Draft</button>
        <button class="btn btn-deny" data-action="deny">Cancel</button>
      </div>
    `;
  }

  return `
    <div class="message-row" id="${messageId}">
      <div class="assistant-avatar">
        <img src="../icons/logo.png" alt="ArgusAI" width="24" height="24">
      </div>
      <div class="message-bubble assistant">
        <p>${formatMessageText(text)}</p>
        ${actionsHtml}
      </div>
    </div>
  `;
}

function setupConfirmationButtons(
  messageId: string,
  confirmationToken: string,
  actions: ProposedAction[]
) {
  const container = document.querySelector(`[data-message-id="${messageId}"]`);
  if (!container) return;

  const approveBtn = container.querySelector('[data-action="approve"]');
  const denyBtn = container.querySelector('[data-action="deny"]');

  approveBtn?.addEventListener('click', async () => {
    await handleConfirmation(confirmationToken, 'approve', actions, container);
  });

  denyBtn?.addEventListener('click', async () => {
    await handleConfirmation(confirmationToken, 'deny', actions, container);
  });
}

async function handleConfirmation(
  token: string,
  decision: 'approve' | 'deny',
  actions: ProposedAction[],
  buttonContainer: Element
) {
  if (!backendClient || !state.userId) return;

  // Disable buttons
  const buttons = buttonContainer.querySelectorAll('button');
  buttons.forEach((btn) => (btn.disabled = true));

  setLoading(true);

  try {
    const response = await backendClient.confirmAction({
      user_id: state.userId,
      confirmation_token: token,
      decision,
    });

    // Execute approved actions
    if (decision === 'approve') {
      for (const result of response.result_actions) {
        if (result.success && result.data) {
          await executeAction({
            action_type: result.action_type,
            action_data: result.data,
            requires_confirmation: false,
            description: result.message,
          });
        }
      }
    }

    // Update UI
    buttonContainer.innerHTML = `<span class="action-result">${decision === 'approve' ? 'Draft Saved!' : 'Cancelled'
      }</span>`;

    addMessage('assistant', response.assistant_text);
  } catch (error) {
    console.error('Confirmation failed:', error);
    addSystemMessage('Action failed. Please try again.');
    buttons.forEach((btn) => (btn.disabled = false));
  } finally {
    setLoading(false);
  }
}

async function executeAction(action: ProposedAction) {
  try {
    switch (action.action_type) {
      case 'create_draft_email': {
        // NOTE: We only create drafts - NO SENDING
        // Users must manually send from their email client
        const data = action.action_data as {
          to: string;
          subject: string;
          body: string;
          thread_id?: string;
        };

        if (state.provider === 'gmail' && gmailClient) {
          const draft = await gmailClient.createDraft(
            data.to,
            data.subject,
            data.body,
            data.thread_id
          );
          console.log('Gmail draft created:', draft.id);
        } else if (state.provider === 'outlook' && outlookClient) {
          const draft = await outlookClient.createDraft(
            data.to,
            data.subject,
            data.body,
            data.thread_id
          );
          console.log('Outlook draft created:', draft.id);
        }
        break;
      }

      case 'mark_as_read': {
        const data = action.action_data as { message_ids?: string[] | string };
        // Ensure message_ids is an array
        const messageIds = Array.isArray(data.message_ids)
          ? data.message_ids
          : (data.message_ids ? [data.message_ids] : []);

        if (messageIds.length === 0) {
          console.error('mark_as_read: No message IDs provided', action.action_data);
          addSystemMessage('Error: No email IDs provided to mark as read.');
          break;
        }

        // Ensure email client is available
        if (!gmailClient && !outlookClient) {
          await refreshEmailClient();
        }

        if (state.provider === 'gmail' && gmailClient) {
          try {
            await gmailClient.markMultipleAsRead(messageIds);
            console.log(`Successfully marked ${messageIds.length} email(s) as read`);
          } catch (error) {
            console.error('Failed to mark emails as read (Gmail):', error);
            addSystemMessage(`Failed to mark emails as read: ${error instanceof Error ? error.message : 'Unknown error'}`);
          }
        } else if (state.provider === 'outlook' && outlookClient) {
          try {
            await outlookClient.markMultipleAsRead(messageIds);
            console.log(`Successfully marked ${messageIds.length} email(s) as read`);
          } catch (error) {
            console.error('Failed to mark emails as read (Outlook):', error);
            addSystemMessage(`Failed to mark emails as read: ${error instanceof Error ? error.message : 'Unknown error'}`);
          }
        } else {
          console.error('Cannot mark as read: no email client available', {
            provider: state.provider,
            hasGmailClient: !!gmailClient,
            hasOutlookClient: !!outlookClient
          });
          addSystemMessage('Error: Email client not available. Please sign in again.');
        }
        break;
      }
      case 'add_ignore_rule': {
        const data = action.action_data as { type: 'email' | 'domain'; value: string };
        if (backendClient && state.userId) {
          const rule = await backendClient.addIgnoreRule(state.userId, data.type, data.value);
          state.ignoreRules.push(rule);
        }
        break;
      }

      default:
        console.log('Unknown action type:', action.action_type);
    }
  } catch (error) {
    console.error('Action execution failed:', error);
  }
}


// ============== UI Helpers ==============

function addMessage(role: 'user' | 'assistant', content: string) {
  const messageId = `msg-${Date.now()}`;
  const avatarClass = role === 'user' ? 'user-avatar' : 'assistant-avatar';
  const avatarEmoji = role === 'user' ? '' : '';

  const avatarContent = role === 'user'
    ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4"/><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/></svg>`
    : `<img src="../icons/logo.png" alt="ArgusAI" width="24" height="24">`;

  const html = `
    <div class="message-row ${role}" id="${messageId}">
      <div class="${avatarClass}">${avatarContent}</div>
      <div class="message-bubble ${role}">
        <p>${formatMessageText(content)}</p>
      </div>
    </div>
  `;

  elements.chatMessages.insertAdjacentHTML('beforeend', html);
  scrollToBottom();

  if (role === 'assistant') {
    state.lastAssistantMessage = content;
  }
}

function addSystemMessage(content: string) {
  addMessage('assistant', content);
}

function scrollToBottom() {
  elements.chatMessages.scrollTop = elements.chatMessages.scrollHeight;
}

function formatMessageText(text: string): string {
  // Escape HTML first
  let formatted = escapeHtml(text);

  // Convert markdown-like formatting
  formatted = formatted
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    .replace(/`(.*?)`/g, '<code>$1</code>')
    .replace(/\n/g, '<br>');

  return formatted;
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ============== Start ==============

init();

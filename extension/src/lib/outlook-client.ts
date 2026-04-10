/**
 * Microsoft Graph API client for Outlook email operations.
 * Implements similar interface to GmailApiClient for provider abstraction.
 */

import type {
  OutlookMessage,
  OutlookMessageListResponse,
  EmailSummary,
  IgnoreRule,
  OutlookContactListResponse,
} from './types';

const GRAPH_API_BASE = 'https://graph.microsoft.com/v1.0';

/**
 * Outlook API client that uses Microsoft Graph API.
 */
export class OutlookApiClient {
  private accessToken: string;

  constructor(accessToken: string) {
    this.accessToken = accessToken;
  }

  /**
   * Make an authenticated request to Microsoft Graph API.
   */
  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${GRAPH_API_BASE}${endpoint}`;
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(
        `Graph API error: ${response.status} - ${error.error?.message || 'Unknown error'}`
      );
    }

    return response.json();
  }

  /**
   * Get the user's email address from profile.
   */
  async getProfile(): Promise<{ emailAddress: string; displayName: string }> {
    const profile = await this.request<{ mail: string; displayName: string }>('/me');
    return {
      emailAddress: profile.mail,
      displayName: profile.displayName,
    };
  }

  /**
   * List emails from today (read and unread).
   */
  async listEmailsToday(maxResults: number = 500): Promise<OutlookMessageListResponse> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayISO = today.toISOString();

    const filter = encodeURIComponent(
      `receivedDateTime ge ${todayISO}`
    );
    const select = 'id,conversationId,subject,bodyPreview,from,receivedDateTime,isRead';

    return this.request(
      `/me/mailFolders/inbox/messages?$filter=${filter}&$select=${select}&$top=${maxResults}&$orderby=receivedDateTime desc`
    );
  }

  /**
   * List contacts from Microsoft Graph API.
   */
  async listContacts(maxResults: number = 1000): Promise<OutlookContactListResponse> {
    return this.request(
      `/me/contacts?$select=id,displayName,givenName,surname,emailAddresses&$top=${maxResults}`
    );
  }

  /**
   * Get full message details.
   */
  async getMessage(messageId: string): Promise<OutlookMessage> {
    return this.request(`/me/messages/${messageId}`);
  }

  /**
   * Get multiple messages.
   */
  async getMessages(messageIds: string[]): Promise<OutlookMessage[]> {
    const promises = messageIds.map((id) => this.getMessage(id));
    return Promise.all(promises);
  }

  /**
   * Mark a message as read.
   */
  async markAsRead(messageId: string): Promise<void> {
    await this.request(`/me/messages/${messageId}`, {
      method: 'PATCH',
      body: JSON.stringify({ isRead: true }),
    });
  }

  /**
   * Mark multiple messages as read.
   */
  async markMultipleAsRead(messageIds: string[]): Promise<void> {
    await Promise.all(messageIds.map((id) => this.markAsRead(id)));
  }

  /**
   * Create a draft email.
   */
  async createDraft(
    to: string,
    subject: string,
    body: string,
    conversationId?: string
  ): Promise<{ id: string }> {
    const draft = {
      subject,
      body: {
        contentType: 'Text',
        content: body,
      },
      toRecipients: [
        {
          emailAddress: {
            address: to,
          },
        },
      ],
      ...(conversationId && { conversationId }),
    };

    return this.request('/me/messages', {
      method: 'POST',
      body: JSON.stringify(draft),
    });
  }

  /**
   * Search emails with a filter query.
   * Supports OData filter syntax for Microsoft Graph API.
   */
  async searchEmails(
    filter?: string,
    searchText?: string,
    maxResults: number = 50
  ): Promise<OutlookMessageListResponse> {
    const params = new URLSearchParams();

    if (filter) {
      params.append('$filter', filter);
    }

    if (searchText) {
      params.append('$search', `"${searchText}"`);
    }

    params.append('$select', 'id,conversationId,subject,bodyPreview,from,receivedDateTime,isRead');
    params.append('$top', maxResults.toString());
    params.append('$orderby', 'receivedDateTime desc');

    return this.request(`/me/messages?${params.toString()}`);
  }

  /**
   * Search emails by sender email address.
   */
  async searchEmailsBySender(
    senderEmail: string,
    maxResults: number = 50
  ): Promise<OutlookMessageListResponse> {
    const filter = `from/emailAddress/address eq '${senderEmail}'`;
    return this.searchEmails(filter, undefined, maxResults);
  }

  /**
   * Search emails by sender name.
   */
  async searchEmailsBySenderName(
    senderName: string,
    maxResults: number = 50
  ): Promise<OutlookMessageListResponse> {
    const filter = `contains(from/emailAddress/name, '${senderName}') or contains(from/emailAddress/address, '${senderName}')`;
    return this.searchEmails(filter, undefined, maxResults);
  }

  /**
   * Extract sender email from Outlook message.
   */
  extractFrom(message: OutlookMessage): string {
    return message.from?.emailAddress?.address || 'Unknown';
  }

  /**
   * Extract subject from message.
   */
  extractSubject(message: OutlookMessage): string {
    return message.subject || '(No subject)';
  }

  /**
   * Extract date from message.
   */
  extractDate(message: OutlookMessage): string {
    return message.receivedDateTime;
  }

  /**
   * Convert an Outlook message to EmailSummary.
   */
  toEmailSummary(message: OutlookMessage): EmailSummary {
    return {
      message_id: message.id,
      thread_id: message.conversationId,
      from_address: this.extractFrom(message),
      subject: this.extractSubject(message),
      snippet: message.bodyPreview || '',
      date: this.extractDate(message),
      is_read: message.isRead,
    };
  }

  /**
   * Check if an email should be ignored based on rules.
   */
  shouldIgnore(message: OutlookMessage, ignoreRules: IgnoreRule[]): boolean {
    const from = this.extractFrom(message).toLowerCase();

    for (const rule of ignoreRules) {
      if (rule.type === 'email' && from === rule.value.toLowerCase()) {
        return true;
      }
      if (rule.type === 'domain') {
        const domain = from.split('@')[1];
        if (domain && domain === rule.value.toLowerCase()) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Redact quoted replies and signatures from email body.
   */
  redactQuotedContent(body: string): string {
    const patterns = [
      /On .+ wrote:[\s\S]*/i,
      /^>.*$/gm,
      /^-{2,}.*Original Message.*-{2,}[\s\S]*/im,
      /^_{2,}[\s\S]*From:[\s\S]*/im,
      /--\s*\n[\s\S]*$/,
      /^Sent from my .*$/im,
      // Outlook-specific patterns
      /^From:.*\nSent:.*\nTo:.*\nSubject:[\s\S]*/im,
      /<https?:\/\/aka\.ms\/.*>/g,
    ];

    let cleaned = body;
    for (const pattern of patterns) {
      cleaned = cleaned.replace(pattern, '');
    }

    return cleaned.trim();
  }
}

// ============== Microsoft OAuth Configuration ==============

/**
 * Microsoft OAuth configuration for launchWebAuthFlow.
 * Note: You'll need to register an app in Azure AD and get a client ID.
 */
export const MICROSOFT_OAUTH_CONFIG = {
  // Client ID is injected at build time from .env file
  // Set MICROSOFT_CLIENT_ID in extension/.env before building
  clientId: process.env.MICROSOFT_CLIENT_ID || '',
  // Scopes needed for email operations (read, create drafts, mark as read)
  // Note: We do NOT request Mail.Send - only create drafts, never send
  scopes: [
    'openid',
    'profile',
    'email',
    'User.Read',
    'Mail.Read',
    'Mail.ReadWrite', // For creating drafts and marking as read
    'Contacts.Read',
  ],
  // Authorization endpoint
  authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  // Token endpoint (for refresh)
  tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
};

/**
 * Build the Microsoft OAuth authorization URL for launchWebAuthFlow.
 */
export function buildMicrosoftAuthUrl(redirectUrl: string): string {
  const params = new URLSearchParams({
    client_id: MICROSOFT_OAUTH_CONFIG.clientId,
    response_type: 'token',
    redirect_uri: redirectUrl,
    scope: MICROSOFT_OAUTH_CONFIG.scopes.join(' '),
    response_mode: 'fragment',
    prompt: 'select_account',
  });

  return `${MICROSOFT_OAUTH_CONFIG.authUrl}?${params.toString()}`;
}

/**
 * Parse the access token from the redirect URL fragment.
 */
export function parseAuthResponse(responseUrl: string): {
  accessToken: string | null;
  expiresIn: number | null;
  error: string | null;
} {
  try {
    const url = new URL(responseUrl);
    const fragment = url.hash.substring(1);
    const params = new URLSearchParams(fragment);

    const error = params.get('error');
    if (error) {
      return {
        accessToken: null,
        expiresIn: null,
        error: params.get('error_description') || error,
      };
    }

    const accessToken = params.get('access_token');
    const expiresIn = params.get('expires_in');

    return {
      accessToken,
      expiresIn: expiresIn ? parseInt(expiresIn, 10) : null,
      error: null,
    };
  } catch {
    return {
      accessToken: null,
      expiresIn: null,
      error: 'Failed to parse auth response',
    };
  }
}

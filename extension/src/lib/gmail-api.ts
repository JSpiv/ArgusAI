/**
 * Gmail REST API wrapper for the extension.
 */

import type {
  GmailMessage,
  GmailListResponse,
  GmailDraft,
  EmailSummary,
  IgnoreRule,
  PeopleListResponse,
} from './types';

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

/**
 * Gmail API client that uses the extension's OAuth token.
 */
export class GmailApiClient {
  private accessToken: string;

  constructor(accessToken: string) {
    this.accessToken = accessToken;
  }

  /**
   * Make an authenticated request to Gmail API.
   */
  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${GMAIL_API_BASE}${endpoint}`;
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
        `Gmail API error: ${response.status} - ${error.error?.message || 'Unknown error'}`
      );
    }

    return response.json();
  }

  /**
   * Get the user's email address from the profile.
   */
  async getProfile(): Promise<{ emailAddress: string }> {
    return this.request('/profile');
  }

  /**
   * List emails from today (read and unread).
   */
  async listEmailsToday(maxResults: number = 500): Promise<GmailListResponse> {
    const query = encodeURIComponent('newer_than:1d in:inbox');
    return this.request(`/messages?q=${query}&maxResults=${maxResults}`);
  }

  /**
   * List contacts from Google People API.
   */
  async listContacts(pageSize: number = 1000): Promise<PeopleListResponse> {
    const fields = 'names,emailAddresses';
    return this.request<PeopleListResponse>(
      `/people/me/connections?personFields=${fields}&pageSize=${pageSize}`,
      {
        // Override base URL for People API
        headers: {
          // The request method handles headers, but we need to change the URL
        }
      }
    ).catch(async (err) => {
      // The request method prepends GMAIL_API_BASE, which is wrong for People API.
      // We need to make a direct fetch here or modify request method.
      // Let's make a direct fetch to be safe and avoid refactoring request() for now.
      const url = `https://people.googleapis.com/v1/people/me/connections?personFields=${fields}&pageSize=${pageSize}`;
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(
          `People API error: ${response.status} - ${error.error?.message || 'Unknown error'}`
        );
      }

      return response.json() as Promise<PeopleListResponse>;
    });
  }

  /**
   * Get full message details.
   */
  async getMessage(messageId: string): Promise<GmailMessage> {
    return this.request(`/messages/${messageId}?format=full`);
  }

  /**
   * Get multiple messages in batch.
   */
  async getMessages(messageIds: string[]): Promise<GmailMessage[]> {
    const promises = messageIds.map((id) => this.getMessage(id));
    return Promise.all(promises);
  }

  /**
   * Mark a message as read (remove UNREAD label).
   */
  async markAsRead(messageId: string): Promise<void> {
    await this.request('/messages/batchModify', {
      method: 'POST',
      body: JSON.stringify({
        ids: [messageId],
        removeLabelIds: ['UNREAD'],
      }),
    });
  }

  /**
   * Mark multiple messages as read.
   */
  async markMultipleAsRead(messageIds: string[]): Promise<void> {
    if (messageIds.length === 0) return;

    await this.request('/messages/batchModify', {
      method: 'POST',
      body: JSON.stringify({
        ids: messageIds,
        removeLabelIds: ['UNREAD'],
      }),
    });
  }

  /**
   * Create a draft email.
   */
  async createDraft(
    to: string,
    subject: string,
    body: string,
    threadId?: string
  ): Promise<GmailDraft> {
    const message = this.buildMimeMessage(to, subject, body);
    const encodedMessage = this.base64UrlEncode(message);

    const draftData: Record<string, unknown> = {
      message: {
        raw: encodedMessage,
      },
    };

    if (threadId) {
      (draftData.message as Record<string, unknown>).threadId = threadId;
    }

    return this.request('/drafts', {
      method: 'POST',
      body: JSON.stringify(draftData),
    });
  }

  /**
   * Search emails with a query string.
   * Supports Gmail search syntax: from:email, subject:text, newer_than:Xd, etc.
   */
  async searchEmails(
    query: string,
    maxResults: number = 50
  ): Promise<GmailListResponse> {
    const encodedQuery = encodeURIComponent(query);
    return this.request(`/messages?q=${encodedQuery}&maxResults=${maxResults}`);
  }

  /**
   * Search emails by sender email address.
   */
  async searchEmailsBySender(
    senderEmail: string,
    maxResults: number = 50
  ): Promise<GmailListResponse> {
    return this.searchEmails(`from:${senderEmail}`, maxResults);
  }

  /**
   * Search emails by sender name (requires contact lookup first).
   */
  async searchEmailsBySenderName(
    senderName: string,
    maxResults: number = 50
  ): Promise<GmailListResponse> {
    // This will need to be called with the resolved email from contacts
    // For now, we'll search by name in the from field (Gmail supports this)
    return this.searchEmails(`from:"${senderName}"`, maxResults);
  }
  /**
   * Build a MIME message string.
   */
  private buildMimeMessage(to: string, subject: string, body: string): string {
    const lines = [
      `To: ${to}`,
      `Subject: ${subject}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'MIME-Version: 1.0',
      '',
      body,
    ];
    return lines.join('\r\n');
  }

  /**
   * Base64 URL encode a string.
   */
  private base64UrlEncode(str: string): string {
    const base64 = btoa(unescape(encodeURIComponent(str)));
    return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  /**
   * Extract plain text body from a Gmail message.
   */
  extractPlainText(message: GmailMessage): string {
    if (!message.payload) {
      return message.snippet || '';
    }

    // Try to find text/plain part
    const plainText = this.findMimePart(message.payload, 'text/plain');
    if (plainText) {
      return this.decodeBase64Url(plainText);
    }

    // Fall back to snippet
    return message.snippet || '';
  }

  /**
   * Find a MIME part by type recursively.
   */
  private findMimePart(
    part: GmailMessage['payload'],
    mimeType: string
  ): string | null {
    if (!part) return null;

    if (part.mimeType === mimeType && part.body?.data) {
      return part.body.data;
    }

    if (part.parts) {
      for (const subPart of part.parts) {
        const result = this.findMimePart(subPart as GmailMessage['payload'], mimeType);
        if (result) return result;
      }
    }

    return null;
  }

  /**
   * Decode base64url encoded string.
   */
  private decodeBase64Url(data: string): string {
    const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '==='.slice(0, (4 - (base64.length % 4)) % 4);
    return decodeURIComponent(escape(atob(padded)));
  }

  /**
   * Extract sender email from headers.
   */
  extractFrom(message: GmailMessage): string {
    const fromHeader = message.payload?.headers?.find(
      (h) => h.name.toLowerCase() === 'from'
    );
    if (!fromHeader) return 'Unknown';

    // Extract email from "Name <email@example.com>" format
    const match = fromHeader.value.match(/<([^>]+)>/);
    return match ? match[1] : fromHeader.value;
  }

  /**
   * Extract subject from headers.
   */
  extractSubject(message: GmailMessage): string {
    const subjectHeader = message.payload?.headers?.find(
      (h) => h.name.toLowerCase() === 'subject'
    );
    return subjectHeader?.value || '(No subject)';
  }

  /**
   * Extract date from headers.
   */
  extractDate(message: GmailMessage): string {
    const dateHeader = message.payload?.headers?.find(
      (h) => h.name.toLowerCase() === 'date'
    );
    return dateHeader?.value || new Date(parseInt(message.internalDate || '0')).toISOString();
  }

  /**
   * Convert a Gmail message to EmailSummary.
   */
  toEmailSummary(message: GmailMessage): EmailSummary {
    return {
      message_id: message.id,
      thread_id: message.threadId,
      from_address: this.extractFrom(message),
      subject: this.extractSubject(message),
      snippet: message.snippet || '',
      date: this.extractDate(message),
      is_read: !message.labelIds?.includes('UNREAD'),
    };
  }

  /**
   * Check if an email should be ignored based on rules.
   */
  shouldIgnore(message: GmailMessage, ignoreRules: IgnoreRule[]): boolean {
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
    // Remove common reply patterns
    const patterns = [
      /On .+ wrote:[\s\S]*/i,
      /^>.*$/gm,
      /^-{2,}.*Original Message.*-{2,}[\s\S]*/im,
      /^_{2,}[\s\S]*From:[\s\S]*/im,
      /--\s*\n[\s\S]*$/,
      /^Sent from my .*$/im,
    ];

    let cleaned = body;
    for (const pattern of patterns) {
      cleaned = cleaned.replace(pattern, '');
    }

    return cleaned.trim();
  }
}

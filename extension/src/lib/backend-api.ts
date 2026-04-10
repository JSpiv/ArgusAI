/**
 * Backend API client for the extension.
 */

import type {
  SessionInitResponse,
  IgnoreRule,
  Contact,
  AssistantHandleRequest,
  AssistantHandleResponse,
  AssistantConfirmRequest,
  AssistantConfirmResponse,
  EmailProvider,
} from './types';

// Get backend URL from storage or use default
const getBackendUrl = async (): Promise<string> => {
  try {
    const result = await chrome.storage.local.get('backendUrl');
    return result.backendUrl || 'http://localhost:8000';
  } catch {
    return 'http://localhost:8000';
  }
};

/**
 * Backend API client.
 */
export class BackendApiClient {
  private baseUrl: string;

  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl || 'http://localhost:8000';
  }

  /**
   * Initialize from storage.
   */
  static async create(): Promise<BackendApiClient> {
    const url = await getBackendUrl();
    return new BackendApiClient(url);
  }

  /**
   * Make a request to the backend.
   */
  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(
        `Backend error: ${response.status} - ${error.detail || 'Unknown error'}`
      );
    }

    return response.json();
  }

  /**
   * Health check.
   */
  async health(): Promise<{ status: string }> {
    return this.request('/healthz');
  }

  /**
   * Initialize session (create or lookup user).
   */
  async initSession(
    emailAddress: string,
    provider: EmailProvider = 'gmail'
  ): Promise<SessionInitResponse> {
    return this.request('/session/init', {
      method: 'POST',
      body: JSON.stringify({
        email_address: emailAddress,
        provider,
      }),
    });
  }

  // ============== Ignore Rules ==============

  /**
   * List ignore rules for a user.
   */
  async listIgnoreRules(userId: string): Promise<IgnoreRule[]> {
    return this.request(`/ignore-rules?user_id=${userId}`);
  }

  /**
   * Add an ignore rule.
   */
  async addIgnoreRule(
    userId: string,
    type: 'email' | 'domain',
    value: string
  ): Promise<IgnoreRule> {
    return this.request('/ignore-rules', {
      method: 'POST',
      body: JSON.stringify({
        user_id: userId,
        type,
        value,
      }),
    });
  }

  /**
   * Delete an ignore rule.
   */
  async deleteIgnoreRule(ruleId: string): Promise<void> {
    await this.request(`/ignore-rules/${ruleId}`, {
      method: 'DELETE',
    });
  }

  // ============== Contacts ==============

  /**
   * List contacts for a user.
   */
  async listContacts(userId: string): Promise<Contact[]> {
    return this.request(`/contacts?user_id=${userId}`);
  }

  /**
   * Add a contact.
   */
  async addContact(
    userId: string,
    name: string,
    email: string
  ): Promise<Contact> {
    return this.request('/contacts', {
      method: 'POST',
      body: JSON.stringify({
        user_id: userId,
        name,
        email,
      }),
    });
  }

  /**
   * Delete a contact.
   */
  async deleteContact(contactId: string): Promise<void> {
    await this.request(`/contacts/${contactId}`, {
      method: 'DELETE',
    });
  }

  /**
   * Import multiple contacts.
   */
  async importContacts(userId: string, contacts: { name: string; email: string }[]): Promise<void> {
    await this.request(`/contacts/import?user_id=${userId}`, {
      method: 'POST',
      body: JSON.stringify(contacts),
    });
  }

  // ============== Usage ==============

  /**
   * Get current month token usage for a user.
   */
  async getUsage(userId: string): Promise<{
    user_id: string;
    year_month: string;
    tokens_used: number;
    monthly_token_limit: number;
    requests_made: number;
    tokens_remaining: number;
  }> {
    return this.request(`/usage?user_id=${userId}`);
  }

  // ============== Assistant ==============

  /**
   * Handle an assistant prompt.
   */
  async handlePrompt(
    request: AssistantHandleRequest
  ): Promise<AssistantHandleResponse> {
    return this.request('/assistant/handle', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

  /**
   * Confirm or deny an action.
   */
  async confirmAction(
    request: AssistantConfirmRequest
  ): Promise<AssistantConfirmResponse> {
    return this.request('/assistant/confirm', {
      method: 'POST',
      body: JSON.stringify(request),
    });
  }

}

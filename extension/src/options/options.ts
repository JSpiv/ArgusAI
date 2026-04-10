/**
 * ArgusAI Options Page
 */

import { BackendApiClient } from '../lib/backend-api';
import { GmailApiClient } from '../lib/gmail-api';
import { OutlookApiClient } from '../lib/outlook-client';
import type { IgnoreRule, Contact, EmailProvider } from '../lib/types';

// ============== State ==============

interface State {
  userId: string | null;
  emailAddress: string | null;
  provider: EmailProvider | null;
  backendUrl: string;
  ignoreRules: IgnoreRule[];
  contacts: Contact[];
}

const state: State = {
  userId: null,
  emailAddress: null,
  provider: null,
  backendUrl: 'http://localhost:8000',
  ignoreRules: [],
  contacts: [],
};

let backendClient: BackendApiClient | null = null;

// ============== DOM Elements ==============

const elements = {
  // Auth elements
  authStatus: document.getElementById('authStatus')!,
  signInButtons: document.getElementById('signInButtons')!,
  signInGoogle: document.getElementById('signInGoogle')!,
  signInMicrosoft: document.getElementById('signInMicrosoft')!,
  signedInState: document.getElementById('signedInState')!,
  userEmail: document.getElementById('userEmail')!,
  userProvider: document.getElementById('userProvider')!,
  signOutBtn: document.getElementById('signOutBtn')!,
  authMessage: document.getElementById('authMessage')!,

  // Connection elements
  connectionStatus: document.getElementById('connectionStatus')!,
  backendUrl: document.getElementById('backendUrl') as HTMLInputElement,
  saveUrlBtn: document.getElementById('saveUrlBtn')!,
  testConnectionBtn: document.getElementById('testConnectionBtn')!,
  connectionMessage: document.getElementById('connectionMessage')!,

  // Ignore rules elements
  ignoreType: document.getElementById('ignoreType') as HTMLSelectElement,
  ignoreValue: document.getElementById('ignoreValue') as HTMLInputElement,
  addIgnoreBtn: document.getElementById('addIgnoreBtn')!,
  ignoreList: document.getElementById('ignoreList')!,

  // Contacts elements
  contactName: document.getElementById('contactName') as HTMLInputElement,
  contactEmail: document.getElementById('contactEmail') as HTMLInputElement,
  addContactBtn: document.getElementById('addContactBtn')!,
  contactList: document.getElementById('contactList')!,

  // Import elements
  importContactsBtn: document.getElementById('importContactsBtn')!,
  importStatus: document.getElementById('importStatus')!,
};

// ============== Initialization ==============

async function init() {
  // Load saved settings
  await loadSettings();

  // Set up event listeners
  setupEventListeners();

  // Check auth status
  await checkAuthStatus();

  // Test backend connection
  await testConnection();

  // Load data if connected
  if (state.userId) {
    await loadData();
  }

}

function setupEventListeners() {
  // Auth event listeners
  elements.signInGoogle.addEventListener('click', signInWithGoogle);
  elements.signInMicrosoft.addEventListener('click', signInWithMicrosoft);
  elements.signOutBtn.addEventListener('click', signOut);

  // Connection event listeners
  elements.saveUrlBtn.addEventListener('click', saveBackendUrl);
  elements.testConnectionBtn.addEventListener('click', testConnection);
  elements.addIgnoreBtn.addEventListener('click', addIgnoreRule);
  elements.addContactBtn.addEventListener('click', addContact);
  elements.importContactsBtn.addEventListener('click', importContacts);

  // Enter key handlers
  elements.ignoreValue.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') addIgnoreRule();
  });

  elements.contactEmail.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') addContact();
  });
}

async function loadSettings() {
  try {
    const result = await chrome.storage.local.get([
      'backendUrl',
      'userId',
      'emailAddress',
      'currentProvider',
    ]);

    if (result.backendUrl) {
      state.backendUrl = result.backendUrl;
      elements.backendUrl.value = result.backendUrl;
    } else {
      elements.backendUrl.value = state.backendUrl;
    }

    if (result.userId) {
      state.userId = result.userId;
    }

    if (result.emailAddress) {
      state.emailAddress = result.emailAddress;
    }

    if (result.currentProvider) {
      state.provider = result.currentProvider;
    }
  } catch (error) {
    console.error('Failed to load settings:', error);
  }
}

// ============== Authentication ==============

async function checkAuthStatus() {
  if (state.provider && state.emailAddress) {
    updateAuthUI(true);
  } else {
    // Try to get user info from current provider
    try {
      const providerResponse = await chrome.runtime.sendMessage({ type: 'GET_CURRENT_PROVIDER' });
      if (providerResponse.success && providerResponse.provider) {
        state.provider = providerResponse.provider;

        // Get user info based on provider
        const messageType = providerResponse.provider === 'gmail'
          ? 'GET_USER_INFO'
          : 'GET_MICROSOFT_USER_INFO';

        const userResponse = await chrome.runtime.sendMessage({ type: messageType });
        if (userResponse.success && userResponse.email) {
          state.emailAddress = userResponse.email;
          await chrome.storage.local.set({
            emailAddress: userResponse.email,
            currentProvider: state.provider,
          });
          updateAuthUI(true);
          return;
        }
      }
    } catch (error) {
      console.error('Failed to check auth status:', error);
    }

    updateAuthUI(false);
  }
}

function updateAuthUI(isAuthenticated: boolean) {
  if (isAuthenticated && state.emailAddress && state.provider) {
    elements.signInButtons.classList.add('hidden');
    elements.signedInState.classList.remove('hidden');
    elements.userEmail.textContent = state.emailAddress;
    elements.userProvider.textContent = state.provider === 'gmail' ? 'Gmail' : 'Outlook';
    elements.userProvider.className = `badge badge-${state.provider}`;
    elements.authStatus.textContent = 'Connected';
    elements.authStatus.className = 'badge badge-email';
  } else {
    elements.signInButtons.classList.remove('hidden');
    elements.signedInState.classList.add('hidden');
    elements.authStatus.textContent = 'Not connected';
    elements.authStatus.className = 'badge';
  }
}

async function signInWithGoogle() {
  try {
    elements.signInGoogle.setAttribute('disabled', 'true');
    showAuthMessage('Signing in with Google...', 'success');

    // Get auth token
    const tokenResponse = await chrome.runtime.sendMessage({
      type: 'GET_AUTH_TOKEN',
      interactive: true
    });

    if (!tokenResponse.success) {
      throw new Error(tokenResponse.error || 'Failed to get Google token');
    }

    // Get user info
    const userResponse = await chrome.runtime.sendMessage({ type: 'GET_USER_INFO' });
    if (!userResponse.success) {
      throw new Error(userResponse.error || 'Failed to get user info');
    }

    // Set provider
    await chrome.runtime.sendMessage({ type: 'SET_CURRENT_PROVIDER', provider: 'gmail' });

    // Update state
    state.provider = 'gmail';
    state.emailAddress = userResponse.email;
    await chrome.storage.local.set({
      emailAddress: userResponse.email,
      currentProvider: 'gmail',
    });

    // Init session with backend
    await initSessionWithBackend();

    updateAuthUI(true);
    showAuthMessage('Signed in with Google successfully!', 'success');

    // Load user data
    await loadData();
  } catch (error) {
    console.error('Google sign-in failed:', error);
    showAuthMessage(
      `Sign-in failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      'error'
    );
  } finally {
    elements.signInGoogle.removeAttribute('disabled');
  }
}

async function signInWithMicrosoft() {
  try {
    elements.signInMicrosoft.setAttribute('disabled', 'true');
    showAuthMessage('Signing in with Microsoft...', 'success');

    // Get auth token via launchWebAuthFlow
    const tokenResponse = await chrome.runtime.sendMessage({
      type: 'GET_MICROSOFT_AUTH_TOKEN',
      interactive: true
    });

    if (!tokenResponse.success) {
      throw new Error(tokenResponse.error || 'Failed to get Microsoft token');
    }

    // Get user info
    const userResponse = await chrome.runtime.sendMessage({ type: 'GET_MICROSOFT_USER_INFO' });
    if (!userResponse.success) {
      throw new Error(userResponse.error || 'Failed to get user info');
    }

    // Set provider
    await chrome.runtime.sendMessage({ type: 'SET_CURRENT_PROVIDER', provider: 'outlook' });

    // Update state
    state.provider = 'outlook';
    state.emailAddress = userResponse.email;
    await chrome.storage.local.set({
      emailAddress: userResponse.email,
      currentProvider: 'outlook',
    });

    // Init session with backend
    await initSessionWithBackend();

    updateAuthUI(true);
    showAuthMessage('Signed in with Microsoft successfully!', 'success');

    // Load user data
    await loadData();
  } catch (error) {
    console.error('Microsoft sign-in failed:', error);
    showAuthMessage(
      `Sign-in failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      'error'
    );
  } finally {
    elements.signInMicrosoft.removeAttribute('disabled');
  }
}

async function signOut() {
  try {
    // Revoke token based on provider
    if (state.provider === 'gmail') {
      await chrome.runtime.sendMessage({ type: 'REVOKE_AUTH_TOKEN' });
    } else if (state.provider === 'outlook') {
      await chrome.runtime.sendMessage({ type: 'REVOKE_MICROSOFT_AUTH_TOKEN' });
    }

    // Clear state
    state.provider = null;
    state.emailAddress = null;
    state.userId = null;
    state.ignoreRules = [];
    state.contacts = [];

    // Clear storage
    await chrome.storage.local.remove([
      'userId',
      'emailAddress',
      'currentProvider',
      'microsoftToken',
      'microsoftTokenExpiresAt',
    ]);

    // Force UI update
    updateAuthUI(false);

    // Clear fields
    elements.userEmail.textContent = '';
    elements.userProvider.textContent = '';
    elements.userProvider.className = '';

    updateAuthUI(false);
    renderIgnoreRules();
    renderContacts();
    showAuthMessage('Signed out successfully', 'success');
  } catch (error) {
    console.error('Sign out failed:', error);
    showAuthMessage(
      `Sign out failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
      'error'
    );
  }
}

async function initSessionWithBackend() {
  if (!backendClient || !state.emailAddress || !state.provider) {
    // Try to create backend client
    if (!backendClient) {
      backendClient = new BackendApiClient(state.backendUrl);
    }
  }

  if (backendClient && state.emailAddress && state.provider) {
    try {
      const session = await backendClient.initSession(state.emailAddress, state.provider);
      state.userId = session.user_id;
      await chrome.storage.local.set({ userId: session.user_id });
    } catch (error) {
      console.error('Failed to init session with backend:', error);
    }
  }
}

function showAuthMessage(message: string, type: 'success' | 'error') {
  elements.authMessage.textContent = message;
  elements.authMessage.className = `status status-${type}`;
  elements.authMessage.classList.remove('hidden');

  setTimeout(() => {
    elements.authMessage.classList.add('hidden');
  }, 3000);
}

// ============== Connection ==============

async function saveBackendUrl() {
  const url = elements.backendUrl.value.trim();
  if (!url) {
    showMessage('Please enter a valid URL', 'error');
    return;
  }

  state.backendUrl = url;
  await chrome.storage.local.set({ backendUrl: url });

  showMessage('Backend URL saved', 'success');
  await testConnection();
}

async function testConnection() {
  elements.connectionStatus.textContent = 'Testing...';
  elements.connectionStatus.className = 'badge';

  try {
    backendClient = new BackendApiClient(state.backendUrl);
    const health = await backendClient.health();

    if (health.status === 'ok') {
      elements.connectionStatus.textContent = 'Connected';
      elements.connectionStatus.className = 'badge badge-email';
      showMessage('Connected to backend successfully', 'success');

      // Try to get user ID if not set
      if (!state.userId) {
        await tryGetUserId();
      }

      if (state.userId) {
        await loadData();
      }
    }
  } catch (error) {
    elements.connectionStatus.textContent = 'Disconnected';
    elements.connectionStatus.className = 'badge badge-domain';
    showMessage(`Connection failed: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
  }
}

async function tryGetUserId() {
  try {
    if (!state.emailAddress || !state.provider) {
      // Try to get from current provider
      const providerResponse = await chrome.runtime.sendMessage({ type: 'GET_CURRENT_PROVIDER' });
      if (!providerResponse.success || !providerResponse.provider) {
        return;
      }

      state.provider = providerResponse.provider;

      // Get user email based on provider
      const messageType = providerResponse.provider === 'gmail'
        ? 'GET_USER_INFO'
        : 'GET_MICROSOFT_USER_INFO';

      const response = await chrome.runtime.sendMessage({ type: messageType });
      if (response.success && response.email) {
        state.emailAddress = response.email;
      } else {
        return;
      }
    }

    if (state.emailAddress && state.provider && backendClient) {
      const session = await backendClient.initSession(state.emailAddress, state.provider);
      state.userId = session.user_id;
      await chrome.storage.local.set({ userId: session.user_id });
    }
  } catch (error) {
    console.error('Failed to get user ID:', error);
  }
}

async function loadData() {
  if (!backendClient || !state.userId) return;

  try {
    // Load ignore rules
    state.ignoreRules = await backendClient.listIgnoreRules(state.userId);
    renderIgnoreRules();

    // Load contacts
    state.contacts = await backendClient.listContacts(state.userId);
    renderContacts();
  } catch (error) {
    console.error('Failed to load data:', error);
  }
}

// ============== Ignore Rules ==============

async function addIgnoreRule() {
  if (!backendClient || !state.userId) {
    showMessage('Not connected. Please test connection first.', 'error');
    return;
  }

  const type = elements.ignoreType.value as 'email' | 'domain';
  const value = elements.ignoreValue.value.trim().toLowerCase();

  if (!value) {
    showMessage('Please enter an email or domain', 'error');
    return;
  }

  try {
    const rule = await backendClient.addIgnoreRule(state.userId, type, value);
    state.ignoreRules.push(rule);
    renderIgnoreRules();

    elements.ignoreValue.value = '';
    showMessage('Ignore rule added', 'success');
  } catch (error) {
    showMessage(`Failed to add rule: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
  }
}

async function deleteIgnoreRule(ruleId: string) {
  if (!backendClient) return;

  try {
    await backendClient.deleteIgnoreRule(ruleId);
    state.ignoreRules = state.ignoreRules.filter(r => r.id !== ruleId);
    renderIgnoreRules();
  } catch (error) {
    showMessage(`Failed to delete rule: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
  }
}

function renderIgnoreRules() {
  if (state.ignoreRules.length === 0) {
    elements.ignoreList.innerHTML = '<li class="empty-state">No ignore rules yet</li>';
    return;
  }

  elements.ignoreList.innerHTML = state.ignoreRules.map(rule => `
    <li class="list-item" data-id="${rule.id}">
      <div class="list-item-content">
        <span class="badge ${rule.type === 'email' ? 'badge-email' : 'badge-domain'}">${rule.type}</span>
        <span>${escapeHtml(rule.value)}</span>
      </div>
      <button class="btn btn-danger btn-delete-rule" data-id="${rule.id}">Delete</button>
    </li>
  `).join('');

  // Add delete handlers
  elements.ignoreList.querySelectorAll('.btn-delete-rule').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = (btn as HTMLButtonElement).dataset.id;
      if (id) deleteIgnoreRule(id);
    });
  });
}

// ============== Contacts ==============

async function addContact() {
  if (!backendClient || !state.userId) {
    showMessage('Not connected. Please test connection first.', 'error');
    return;
  }

  const name = elements.contactName.value.trim();
  const email = elements.contactEmail.value.trim().toLowerCase();

  if (!name || !email) {
    showMessage('Please enter both name and email', 'error');
    return;
  }

  try {
    const contact = await backendClient.addContact(state.userId, name, email);
    state.contacts.push(contact);
    renderContacts();

    elements.contactName.value = '';
    elements.contactEmail.value = '';
    showMessage('Contact added', 'success');
  } catch (error) {
    showMessage(`Failed to add contact: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
  }
}

async function deleteContact(contactId: string) {
  if (!backendClient) return;

  try {
    await backendClient.deleteContact(contactId);
    state.contacts = state.contacts.filter(c => c.id !== contactId);
    renderContacts();
  } catch (error) {
    showMessage(`Failed to delete contact: ${error instanceof Error ? error.message : 'Unknown error'}`, 'error');
  }
}

function renderContacts() {
  if (state.contacts.length === 0) {
    elements.contactList.innerHTML = '<li class="empty-state">No contacts yet</li>';
    return;
  }

  elements.contactList.innerHTML = state.contacts.map(contact => `
    <li class="list-item" data-id="${contact.id}">
      <div class="list-item-content">
        <strong>${escapeHtml(contact.name)}</strong>
        <span style="color: var(--color-text-secondary);">${escapeHtml(contact.email)}</span>
      </div>
      <button class="btn btn-danger btn-delete-contact" data-id="${contact.id}">Delete</button>
    </li>
  `).join('');

  // Add delete handlers
  elements.contactList.querySelectorAll('.btn-delete-contact').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = (btn as HTMLButtonElement).dataset.id;
      if (id) deleteContact(id);
    });
  });
}

async function importContacts() {
  if (!backendClient || !state.userId) {
    showMessage('Not connected. Please test connection first.', 'error');
    return;
  }

  if (!state.provider) {
    showMessage('Not authenticated with email provider.', 'error');
    return;
  }

  try {
    elements.importContactsBtn.setAttribute('disabled', 'true');
    elements.importContactsBtn.textContent = 'Importing...';

    // Show status
    elements.importStatus.textContent = 'Fetching contacts...';
    elements.importStatus.className = 'status';
    elements.importStatus.classList.remove('hidden');

    let contactsToImport: { name: string; email: string }[] = [];

    if (state.provider === 'gmail') {
      // Get Gmail auth token
      const tokenResponse = await chrome.runtime.sendMessage({
        type: 'GET_AUTH_TOKEN',
        interactive: false // Use cached token if available
      });

      if (!tokenResponse.success) {
        throw new Error(tokenResponse.error || 'Failed to get access token');
      }

      const gmailClient = new GmailApiClient(tokenResponse.token);
      const response = await gmailClient.listContacts();

      if (response.connections && response.connections.length > 0) {
        contactsToImport = response.connections
          .filter(c =>
            c.names &&
            c.names.length > 0 &&
            c.emailAddresses &&
            c.emailAddresses.length > 0
          )
          .map(c => ({
            name: c.names![0].displayName || c.names![0].givenName || 'Unknown',
            email: c.emailAddresses![0].value.toLowerCase()
          }))
          .filter(c => {
            // Validate email format - must have @ and a domain with at least one dot
            if (!c.email || !c.email.includes('@')) return false;
            const parts = c.email.split('@');
            if (parts.length !== 2) return false;
            const domain = parts[1];
            return domain.includes('.') && domain.length > 3; // e.g., gmail.com
          });
      }
    } else if (state.provider === 'outlook') {
      // Get Microsoft auth token
      const tokenResponse = await chrome.runtime.sendMessage({
        type: 'GET_MICROSOFT_AUTH_TOKEN',
        interactive: false // Use cached token if available
      });

      if (!tokenResponse.success) {
        throw new Error(tokenResponse.error || 'Failed to get access token');
      }

      const outlookClient = new OutlookApiClient(tokenResponse.token);
      const response = await outlookClient.listContacts();

      if (response.value && response.value.length > 0) {
        contactsToImport = response.value
          .filter(c => c.emailAddresses && c.emailAddresses.length > 0)
          .map(c => {
            const email = c.emailAddresses[0].address.toLowerCase();
            const name = c.displayName ||
                        (c.givenName && c.surname ? `${c.givenName} ${c.surname}`.trim() : null) ||
                        c.givenName ||
                        c.emailAddresses[0].name ||
                        email.split('@')[0]; // Fallback to email username
            return { name, email };
          })
          .filter(c => {
            // Validate email format - must have @ and a domain with at least one dot
            if (!c.email || !c.email.includes('@')) return false;
            const parts = c.email.split('@');
            if (parts.length !== 2) return false;
            const domain = parts[1];
            return domain.includes('.') && domain.length > 3; // e.g., outlook.com
          });
      }
    }

    if (contactsToImport.length === 0) {
      elements.importStatus.textContent = 'No contacts found to import.';
      elements.importStatus.className = 'status status-warning';
      return;
    }

    elements.importStatus.textContent = `Importing ${contactsToImport.length} contacts...`;

    // Send to backend
    await backendClient.importContacts(state.userId, contactsToImport);

    elements.importStatus.textContent = `Successfully imported ${contactsToImport.length} contacts!`;
    elements.importStatus.className = 'status status-success';

    // Refresh list
    state.contacts = await backendClient.listContacts(state.userId);
    renderContacts();

    setTimeout(() => {
      elements.importStatus.classList.add('hidden');
    }, 3000);

  } catch (error) {
    console.error('Import failed:', error);
    elements.importStatus.textContent = `Import failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
    elements.importStatus.className = 'status status-error';
  } finally {
    elements.importContactsBtn.removeAttribute('disabled');
    elements.importContactsBtn.textContent = 'Import Contacts from Email Provider';
  }
}

// ============== Helpers ==============

function showMessage(message: string, type: 'success' | 'error') {
  elements.connectionMessage.textContent = message;
  elements.connectionMessage.className = `status status-${type}`;
  elements.connectionMessage.classList.remove('hidden');

  setTimeout(() => {
    elements.connectionMessage.classList.add('hidden');
  }, 3000);
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ============== Start ==============

init();

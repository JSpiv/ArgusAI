/**
 * Background service worker for ArgusAI extension.
 * Handles authentication for both Google (Gmail) and Microsoft (Outlook).
 */

import { buildMicrosoftAuthUrl, parseAuthResponse, MICROSOFT_OAUTH_CONFIG } from '../lib/outlook-client';
import type { EmailProvider } from '../lib/types';

// ============== Side Panel Setup ==============

// Open side panel when extension icon is clicked
chrome.action.onClicked.addListener(async (tab) => {
  if (tab.id) {
    await chrome.sidePanel.open({ tabId: tab.id });
  }
});

// Set side panel behavior - open on action click
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// ============== Message Handlers ==============

// Handle messages from content scripts or popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Google Auth
  if (message.type === 'GET_AUTH_TOKEN') {
    getGoogleAuthToken(message.interactive)
      .then((token) => sendResponse({ success: true, token, provider: 'gmail' }))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'REVOKE_AUTH_TOKEN') {
    revokeGoogleAuthToken()
      .then(() => sendResponse({ success: true }))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'GET_USER_INFO') {
    getGoogleUserInfo()
      .then((info) => sendResponse({ success: true, ...info, provider: 'gmail' }))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }

  // Microsoft Auth
  if (message.type === 'GET_MICROSOFT_AUTH_TOKEN') {
    getMicrosoftAuthToken(message.interactive)
      .then((result) => {
        sendResponse({ success: true, ...result, provider: 'outlook' });
      })
      .catch((error) => {
        console.error('Microsoft auth error:', error);
        sendResponse({ success: false, error: error.message });
      });
    return true;
  }

  if (message.type === 'REVOKE_MICROSOFT_AUTH_TOKEN') {
    revokeMicrosoftAuthToken()
      .then(() => sendResponse({ success: true }))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'GET_MICROSOFT_USER_INFO') {
    getMicrosoftUserInfo()
      .then((info) => sendResponse({ success: true, ...info, provider: 'outlook' }))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }

  // Provider-agnostic messages
  if (message.type === 'GET_CURRENT_PROVIDER') {
    getCurrentProvider()
      .then((provider) => sendResponse({ success: true, provider }))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }

  if (message.type === 'SET_CURRENT_PROVIDER') {
    setCurrentProvider(message.provider)
      .then(() => sendResponse({ success: true }))
      .catch((error) => sendResponse({ success: false, error: error.message }));
    return true;
  }
});

// ============== Google Authentication ==============

/**
 * Get Google OAuth access token using chrome.identity.getAuthToken.
 */
async function getGoogleAuthToken(interactive: boolean = true): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!token) {
        reject(new Error('No token returned'));
        return;
      }
      resolve(token);
    });
  });
}

/**
 * Revoke Google auth token.
 */
async function revokeGoogleAuthToken(): Promise<void> {
  const token = await getGoogleAuthToken(false).catch(() => null);
  if (!token) return;

  return new Promise((resolve, reject) => {
    chrome.identity.removeCachedAuthToken({ token }, () => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      // Also revoke on Google's side
      fetch(`https://accounts.google.com/o/oauth2/revoke?token=${token}`)
        .then(() => resolve())
        .catch(() => resolve());
    });
  });
}

/**
 * Get user info from Google.
 */
async function getGoogleUserInfo(): Promise<{ email: string; name?: string }> {
  const token = await getGoogleAuthToken(false);

  const response = await fetch(
    'https://www.googleapis.com/oauth2/v2/userinfo',
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!response.ok) {
    throw new Error('Failed to get user info');
  }

  const data = await response.json();
  return {
    email: data.email,
    name: data.name,
  };
}

// ============== Microsoft Authentication ==============

/**
 * Get Microsoft OAuth access token using chrome.identity.launchWebAuthFlow.
 */
async function getMicrosoftAuthToken(interactive: boolean = true): Promise<{ token: string; expiresIn: number | null }> {
  // First, check if we have a cached token
  const cached = await getCachedMicrosoftToken();
  if (cached && !interactive) {
    return cached;
  }

  // Check if Microsoft Client ID is configured
  if (!MICROSOFT_OAUTH_CONFIG.clientId || MICROSOFT_OAUTH_CONFIG.clientId === '') {
    throw new Error('Microsoft Client ID not configured. Please set MICROSOFT_CLIENT_ID in extension/.env and rebuild.');
  }

  // Need to launch auth flow
  const redirectUrl = chrome.identity.getRedirectURL();
  const authUrl = buildMicrosoftAuthUrl(redirectUrl);

  return new Promise((resolve, reject) => {
    chrome.identity.launchWebAuthFlow(
      {
        url: authUrl,
        interactive,
      },
      async (responseUrl) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!responseUrl) {
          reject(new Error('No response URL returned'));
          return;
        }

        const result = parseAuthResponse(responseUrl);

        if (result.error) {
          reject(new Error(result.error));
          return;
        }

        if (!result.accessToken) {
          reject(new Error('No access token in response'));
          return;
        }

        // Cache the token
        await cacheMicrosoftToken(result.accessToken, result.expiresIn);

        resolve({
          token: result.accessToken,
          expiresIn: result.expiresIn,
        });
      }
    );
  });
}

/**
 * Cache Microsoft token in storage.
 */
async function cacheMicrosoftToken(token: string, expiresIn: number | null): Promise<void> {
  const expiresAt = expiresIn ? Date.now() + (expiresIn * 1000) : null;
  await chrome.storage.local.set({
    microsoftToken: token,
    microsoftTokenExpiresAt: expiresAt,
  });
}

/**
 * Get cached Microsoft token if still valid.
 */
async function getCachedMicrosoftToken(): Promise<{ token: string; expiresIn: number | null } | null> {
  const result = await chrome.storage.local.get(['microsoftToken', 'microsoftTokenExpiresAt']);

  if (!result.microsoftToken) {
    return null;
  }

  // Check if token is expired (with 5 minute buffer)
  if (result.microsoftTokenExpiresAt) {
    const bufferMs = 5 * 60 * 1000;
    if (Date.now() + bufferMs > result.microsoftTokenExpiresAt) {
      // Token expired, clear it
      await chrome.storage.local.remove(['microsoftToken', 'microsoftTokenExpiresAt']);
      return null;
    }

    const expiresIn = Math.floor((result.microsoftTokenExpiresAt - Date.now()) / 1000);
    return { token: result.microsoftToken, expiresIn };
  }

  return { token: result.microsoftToken, expiresIn: null };
}

/**
 * Revoke Microsoft auth token.
 */
async function revokeMicrosoftAuthToken(): Promise<void> {
  // Clear cached token
  await chrome.storage.local.remove(['microsoftToken', 'microsoftTokenExpiresAt']);

  // Microsoft doesn't have a simple revoke endpoint like Google,
  // but clearing the cached token effectively logs the user out
}

/**
 * Get user info from Microsoft Graph.
 */
async function getMicrosoftUserInfo(): Promise<{ email: string; name?: string }> {
  const cached = await getCachedMicrosoftToken();
  if (!cached) {
    throw new Error('No Microsoft token available');
  }

  const response = await fetch(
    'https://graph.microsoft.com/v1.0/me',
    {
      headers: {
        Authorization: `Bearer ${cached.token}`,
      },
    }
  );

  if (!response.ok) {
    throw new Error('Failed to get user info from Microsoft');
  }

  const data = await response.json();
  return {
    email: data.mail || data.userPrincipalName,
    name: data.displayName,
  };
}

// ============== Provider Management ==============

/**
 * Get the currently active email provider.
 */
async function getCurrentProvider(): Promise<EmailProvider | null> {
  const result = await chrome.storage.local.get('currentProvider');
  return result.currentProvider || null;
}

/**
 * Set the current email provider.
 */
async function setCurrentProvider(provider: EmailProvider): Promise<void> {
  await chrome.storage.local.set({ currentProvider: provider });
}

// ============== Startup ==============

// Log service worker startup
console.log('ArgusAI service worker started');

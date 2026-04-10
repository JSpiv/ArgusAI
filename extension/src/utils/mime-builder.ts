/**
 * MIME message builder utilities.
 */

export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
  from?: string;
  replyTo?: string;
  cc?: string;
  bcc?: string;
  inReplyTo?: string;
  references?: string;
}

/**
 * Build a MIME message string from email components.
 */
export function buildMimeMessage(email: EmailMessage): string {
  const headers: string[] = [];

  // Required headers
  headers.push(`To: ${email.to}`);
  headers.push(`Subject: ${encodeSubject(email.subject)}`);

  // Optional headers
  if (email.from) {
    headers.push(`From: ${email.from}`);
  }

  if (email.replyTo) {
    headers.push(`Reply-To: ${email.replyTo}`);
  }

  if (email.cc) {
    headers.push(`Cc: ${email.cc}`);
  }

  if (email.bcc) {
    headers.push(`Bcc: ${email.bcc}`);
  }

  if (email.inReplyTo) {
    headers.push(`In-Reply-To: ${email.inReplyTo}`);
  }

  if (email.references) {
    headers.push(`References: ${email.references}`);
  }

  // Content headers
  headers.push('MIME-Version: 1.0');
  headers.push('Content-Type: text/plain; charset="UTF-8"');
  headers.push('Content-Transfer-Encoding: 7bit');

  // Combine headers and body
  return headers.join('\r\n') + '\r\n\r\n' + email.body;
}

/**
 * Encode subject line for non-ASCII characters.
 */
function encodeSubject(subject: string): string {
  // Check if encoding is needed
  if (/^[\x00-\x7F]*$/.test(subject)) {
    return subject;
  }

  // Use RFC 2047 encoding for non-ASCII
  const encoded = btoa(unescape(encodeURIComponent(subject)));
  return `=?UTF-8?B?${encoded}?=`;
}

/**
 * Base64 URL encode a string (for Gmail API).
 */
export function base64UrlEncode(str: string): string {
  const base64 = btoa(unescape(encodeURIComponent(str)));
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Base64 URL decode a string.
 */
export function base64UrlDecode(str: string): string {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  // Add padding
  const padding = (4 - (base64.length % 4)) % 4;
  base64 += '='.repeat(padding);
  return decodeURIComponent(escape(atob(base64)));
}

/**
 * Parse an email address from various formats.
 * Handles: "Name <email@example.com>" and "email@example.com"
 */
export function parseEmailAddress(address: string): {
  name: string | null;
  email: string;
} {
  const match = address.match(/^(?:"?([^"]*)"?\s)?<?([^>]+)>?$/);

  if (match) {
    return {
      name: match[1]?.trim() || null,
      email: match[2].trim(),
    };
  }

  return {
    name: null,
    email: address.trim(),
  };
}

/**
 * Format an email address with optional display name.
 */
export function formatEmailAddress(email: string, name?: string): string {
  if (name) {
    // Escape quotes in name
    const escapedName = name.replace(/"/g, '\\"');
    return `"${escapedName}" <${email}>`;
  }
  return email;
}

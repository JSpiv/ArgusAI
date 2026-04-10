/**
 * Environment variable declarations for TypeScript.
 * These are injected at build time via webpack DefinePlugin.
 */

declare namespace NodeJS {
  interface ProcessEnv {
    /** Microsoft Azure AD App Client ID for Outlook OAuth */
    MICROSOFT_CLIENT_ID: string;
  }
}

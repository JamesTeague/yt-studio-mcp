import { google } from 'googleapis';
import type { Credentials } from 'google-auth-library';
import type { OAuthConfig, StoredTokens } from './types.js';
import { loadTokens, saveTokens } from './token-store.js';

const REDIRECT_URI = 'http://localhost:3847';

/**
 * Read OAuth credentials from environment variables.
 * Throws with a clear message if either is missing.
 */
export function getOAuthConfig(): OAuthConfig {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId) {
    throw new Error(
      'Missing GOOGLE_CLIENT_ID environment variable. ' +
        'Check your .env file or set it in your shell.',
    );
  }
  if (!clientSecret) {
    throw new Error(
      'Missing GOOGLE_CLIENT_SECRET environment variable. ' +
        'Check your .env file or set it in your shell.',
    );
  }

  return { clientId, clientSecret, redirectUri: REDIRECT_URI };
}

/**
 * Create a bare OAuth2 client (no credentials set).
 * Pass an OAuthConfig or omit to read from env.
 */
export function createOAuth2Client(
  config?: OAuthConfig,
): InstanceType<typeof google.auth.OAuth2> {
  const { clientId, clientSecret, redirectUri } = config ?? getOAuthConfig();
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

/**
 * Create an authenticated OAuth2 client from saved tokens.
 *
 * - Loads tokens from disk (throws if none exist)
 * - Sets credentials on the client
 * - Registers a `tokens` event listener so that when googleapis
 *   auto-refreshes an expired access token, the new token is
 *   persisted to disk automatically
 */
export async function getAuthenticatedClient(
  tokenPath?: string,
): Promise<InstanceType<typeof google.auth.OAuth2>> {
  const tokens = await loadTokens(tokenPath);
  if (!tokens) {
    throw new Error(
      'No saved tokens. Run `npx yt-studio-mcp auth` first.',
    );
  }

  const client = createOAuth2Client();
  client.setCredentials(tokens);

  // When googleapis refreshes the access token, persist it
  client.on('tokens', (refreshedTokens: Credentials) => {
    const merged: StoredTokens = {
      access_token: refreshedTokens.access_token ?? tokens.access_token,
      refresh_token: refreshedTokens.refresh_token ?? tokens.refresh_token,
      expiry_date: refreshedTokens.expiry_date ?? tokens.expiry_date,
      scope: refreshedTokens.scope ?? tokens.scope,
      token_type: refreshedTokens.token_type ?? tokens.token_type,
    };
    // Fire-and-forget — log errors but don't crash the request
    saveTokens(merged, tokenPath).catch((err: unknown) => {
      console.error('Failed to persist refreshed tokens:', err);
    });
  });

  return client;
}

import * as http from 'node:http';
import { exec } from 'node:child_process';
import { URL } from 'node:url';
import type { google as GoogleType } from 'googleapis';
import type { StoredTokens } from './types.js';
import { saveTokens } from './token-store.js';
import { createOAuth2Client } from './oauth-client.js';

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/youtube.force-ssl',
];

const DEFAULT_CALLBACK_PORT = 3847;
const DEFAULT_TIMEOUT_MS = 60_000;

/** Currently running callback server (for test port discovery) */
let _activeServer: http.Server | null = null;

/**
 * Generate the Google OAuth consent URL.
 * Requests offline access with forced consent to ensure a refresh_token.
 */
export function generateAuthUrl(
  client: InstanceType<typeof GoogleType.auth.OAuth2>,
): string {
  return client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
  });
}

/**
 * Start a single-request HTTP server to receive the OAuth callback.
 * Returns the authorization code and server handle (caller closes server).
 *
 * @param port - Port to listen on (0 for random, useful in tests)
 * @param timeoutMs - Reject if no callback within this many ms (default 60s)
 */
export function startCallbackServer(
  port: number = DEFAULT_CALLBACK_PORT,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<{ code: string; server: http.Server }> {
  return new Promise((resolve, reject) => {
    let settled = false;

    const server = http.createServer((req, res) => {
      if (settled) return;

      const url = new URL(req.url ?? '/', `http://localhost:${port}`);
      const error = url.searchParams.get('error');

      if (error) {
        const description = url.searchParams.get('error_description') ?? error;
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end(`<html><body><h1>Authentication failed</h1><p>${description}</p></body></html>`);
        settled = true;
        reject(new Error(description));
        return;
      }

      const code = url.searchParams.get('code');
      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end('<html><body><h1>Missing authorization code</h1></body></html>');
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(
        '<html><body><h1>Authentication successful!</h1>' +
          '<p>You can close this tab.</p></body></html>',
      );

      settled = true;
      resolve({ code, server });
    });

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        server.close();
        _activeServer = null;
        reject(new Error('OAuth callback timeout — no response received'));
      }
    }, timeoutMs);

    server.on('close', () => {
      clearTimeout(timeout);
      _activeServer = null;
    });

    server.listen(port, () => {
      _activeServer = server;
    });
  });
}

/**
 * Exchange the authorization code for tokens, then persist them.
 */
export async function exchangeCodeForTokens(
  client: InstanceType<typeof GoogleType.auth.OAuth2>,
  code: string,
  tokenPath?: string,
): Promise<StoredTokens> {
  const { tokens } = await client.getToken(code);

  const stored: StoredTokens = {
    access_token: tokens.access_token ?? '',
    refresh_token: tokens.refresh_token ?? '',
    expiry_date: tokens.expiry_date ?? 0,
    scope: tokens.scope ?? SCOPES.join(' '),
    token_type: tokens.token_type ?? 'Bearer',
  };

  await saveTokens(stored, tokenPath);
  return stored;
}

/**
 * Run the full interactive OAuth flow:
 * 1. Create client  2. Generate URL  3. Start callback server
 * 4. Open browser   5. Wait for code  6. Exchange for tokens
 */
export async function runAuthFlow(
  tokenPath?: string,
): Promise<StoredTokens> {
  const client = createOAuth2Client();
  const authUrl = generateAuthUrl(client);
  const port = DEFAULT_CALLBACK_PORT;

  const serverPromise = startCallbackServer(port);

  // Open browser (macOS only — this project's only platform)
  exec(`open "${authUrl}"`);

  console.log(`\nIf browser didn't open, visit:\n${authUrl}\n`);
  console.log('Waiting for authentication...');

  const { code, server } = await serverPromise;
  server.close();

  const tokens = await exchangeCodeForTokens(client, code, tokenPath);
  return tokens;
}

/**
 * Test helper — returns the port of the currently running callback server.
 * Only useful when port 0 was passed (OS assigns random port).
 */
export function _testServerPort(): number {
  if (!_activeServer) return 0;
  const addr = _activeServer.address();
  if (typeof addr === 'object' && addr !== null) {
    return addr.port;
  }
  return 0;
}

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { generateAuthUrl, startCallbackServer, exchangeCodeForTokens } from './oauth-flow.js';
import { createOAuth2Client } from './oauth-client.js';
import { loadTokens } from './token-store.js';
import type { StoredTokens } from './types.js';

describe('generateAuthUrl', () => {
  let client: ReturnType<typeof createOAuth2Client>;

  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    client = createOAuth2Client();
  });

  it('produces a URL with youtube.upload, youtube, and youtube.force-ssl scopes', () => {
    const url = generateAuthUrl(client);
    const parsed = new URL(url);
    const scope = parsed.searchParams.get('scope')!;
    expect(scope).toContain('youtube.upload');
    expect(scope).toContain('youtube');
    expect(scope).toContain('youtube.force-ssl');
  });

  it('includes access_type=offline for refresh token', () => {
    const url = generateAuthUrl(client);
    const parsed = new URL(url);
    expect(parsed.searchParams.get('access_type')).toBe('offline');
  });

  it('includes prompt=consent to ensure refresh token on re-auth', () => {
    const url = generateAuthUrl(client);
    const parsed = new URL(url);
    expect(parsed.searchParams.get('prompt')).toBe('consent');
  });
});

describe('startCallbackServer', () => {
  let serverResult: { code: string; server: http.Server } | undefined;

  afterEach(async () => {
    if (serverResult?.server) {
      await new Promise<void>((resolve) => {
        serverResult!.server.close(() => resolve());
      });
      serverResult = undefined;
    }
  });

  it('extracts the code parameter from the callback URL', async () => {
    const serverPromise = startCallbackServer(0); // port 0 = random available port

    // Wait a tick for the server to start, then get the assigned port
    await new Promise((resolve) => setTimeout(resolve, 50));

    // We need the port, but startCallbackServer returns after receiving the code.
    // Use a workaround: make the request and await the promise together.
    const port = await getServerPort(serverPromise);

    const fetchPromise = fetch(`http://localhost:${port}/?code=test-auth-code`);
    serverResult = await serverPromise;

    expect(serverResult.code).toBe('test-auth-code');

    const response = await fetchPromise;
    const html = await response.text();
    expect(html).toContain('successful');
  });

  it('rejects if an error parameter is present', async () => {
    const serverPromise = startCallbackServer(0);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const port = await getServerPort(serverPromise);

    // Fire request (don't await fetch — server will reject the promise)
    fetch(`http://localhost:${port}/?error=access_denied&error_description=User+denied`).catch(
      () => {
        /* expected — server may close before response completes */
      },
    );

    await expect(serverPromise).rejects.toThrow('User denied');
  });

  it('rejects on timeout', async () => {
    // Use a very short timeout for testing
    const serverPromise = startCallbackServer(0, 100); // 100ms timeout

    await expect(serverPromise).rejects.toThrow('timeout');
  }, 5000);
});

describe('exchangeCodeForTokens', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'oauth-flow-test-'));
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('exchanges code for tokens and saves them to disk', async () => {
    const mockTokenResponse = {
      tokens: {
        access_token: 'ya29.mock-access',
        refresh_token: '1//mock-refresh',
        expiry_date: Date.now() + 3600_000,
        scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube',
        token_type: 'Bearer',
      },
    };

    const client = createOAuth2Client();
    // Mock getToken on the client instance
    vi.spyOn(client, 'getToken').mockResolvedValue(mockTokenResponse as any);

    const tokenPath = path.join(tmpDir, 'tokens.json');
    const result = await exchangeCodeForTokens(client, 'mock-code', tokenPath);

    expect(result.access_token).toBe('ya29.mock-access');
    expect(result.refresh_token).toBe('1//mock-refresh');

    // Verify tokens were persisted
    const saved = await loadTokens(tokenPath);
    expect(saved).not.toBeNull();
    expect(saved!.access_token).toBe('ya29.mock-access');
  });
});

/**
 * Helper to extract the port from a startCallbackServer promise.
 * Creates a temporary server probe to discover the port the real server is on.
 * Since startCallbackServer uses port 0 in tests, we need to discover the actual port.
 *
 * Strategy: startCallbackServer internally creates a server. We wrap the promise
 * to extract the server's address. Since we can't access it directly before the
 * promise resolves, we use a small internal hook.
 */
async function getServerPort(
  _serverPromise: Promise<{ code: string; server: http.Server }>,
): Promise<number> {
  // startCallbackServer exposes the port via a side-channel for testing.
  // We wait a tick for the server to be listening, then probe ports.
  // For port 0, the OS assigns a random port. We need the _onListening hook.
  // Fall back to probing — the server sets _testPort on the module for port 0.

  // Import the module to access the test helper
  const mod = await import('./oauth-flow.js');
  if ('_testServerPort' in mod && typeof mod._testServerPort === 'function') {
    return mod._testServerPort();
  }
  throw new Error('Cannot determine server port — _testServerPort not exported');
}

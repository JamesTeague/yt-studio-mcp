import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { getOAuthConfig, createOAuth2Client, getAuthenticatedClient } from './oauth-client.js';
import { saveTokens } from './token-store.js';
import type { StoredTokens } from './types.js';

const SAMPLE_TOKENS: StoredTokens = {
  access_token: 'ya29.test-access-token',
  refresh_token: '1//test-refresh-token',
  expiry_date: Date.now() + 3600_000,
  scope: 'https://www.googleapis.com/auth/youtube.upload',
  token_type: 'Bearer',
};

describe('getOAuthConfig', () => {
  const origId = process.env.GOOGLE_CLIENT_ID;
  const origSecret = process.env.GOOGLE_CLIENT_SECRET;

  afterEach(() => {
    if (origId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = origId;
    if (origSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = origSecret;
  });

  it('reads client ID and secret from env vars', () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';

    const config = getOAuthConfig();
    expect(config.clientId).toBe('test-client-id');
    expect(config.clientSecret).toBe('test-client-secret');
    expect(config.redirectUri).toBe('http://localhost:3847');
  });

  it('throws with clear message if GOOGLE_CLIENT_ID is missing', () => {
    delete process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';

    expect(() => getOAuthConfig()).toThrow('GOOGLE_CLIENT_ID');
  });

  it('throws with clear message if GOOGLE_CLIENT_SECRET is missing', () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    delete process.env.GOOGLE_CLIENT_SECRET;

    expect(() => getOAuthConfig()).toThrow('GOOGLE_CLIENT_SECRET');
  });
});

describe('createOAuth2Client', () => {
  it('returns an OAuth2 instance configured with credentials', () => {
    const client = createOAuth2Client({
      clientId: 'test-id',
      clientSecret: 'test-secret',
      redirectUri: 'http://localhost:3847',
    });

    expect(client).toBeDefined();
    expect(typeof client.setCredentials).toBe('function');
    expect(typeof client.generateAuthUrl).toBe('function');
  });
});

describe('getAuthenticatedClient', () => {
  let tmpDir: string;

  const origId = process.env.GOOGLE_CLIENT_ID;
  const origSecret = process.env.GOOGLE_CLIENT_SECRET;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'oauth-client-test-'));
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
    if (origId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = origId;
    if (origSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = origSecret;
  });

  it('throws if no saved tokens exist', async () => {
    const tokenPath = path.join(tmpDir, 'nonexistent.json');
    await expect(getAuthenticatedClient(tokenPath)).rejects.toThrow(
      'No saved tokens',
    );
  });

  it('loads saved tokens and returns a configured client', async () => {
    const tokenPath = path.join(tmpDir, 'tokens.json');
    await saveTokens(SAMPLE_TOKENS, tokenPath);

    const client = await getAuthenticatedClient(tokenPath);
    expect(client).toBeDefined();
    expect(typeof client.setCredentials).toBe('function');
  });

  it('registers a tokens event listener that persists refreshed tokens', async () => {
    const tokenPath = path.join(tmpDir, 'tokens.json');
    await saveTokens(SAMPLE_TOKENS, tokenPath);

    const client = await getAuthenticatedClient(tokenPath);

    // Simulate googleapis emitting a tokens event (happens on auto-refresh)
    const newTokens = {
      access_token: 'ya29.refreshed-token',
      refresh_token: SAMPLE_TOKENS.refresh_token,
      expiry_date: Date.now() + 7200_000,
      scope: SAMPLE_TOKENS.scope,
      token_type: 'Bearer',
    };
    client.emit('tokens', newTokens);

    // Give the async saveTokens a tick to complete
    await new Promise((resolve) => setTimeout(resolve, 50));

    const content = await fs.readFile(tokenPath, 'utf-8');
    const saved = JSON.parse(content);
    expect(saved.access_token).toBe('ya29.refreshed-token');
  });
});

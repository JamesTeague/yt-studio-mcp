import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { loadTokens, saveTokens, deleteTokens, getTokenPath } from './token-store.js';
import type { StoredTokens } from './types.js';

const SAMPLE_TOKENS: StoredTokens = {
  access_token: 'ya29.test-access-token',
  refresh_token: '1//test-refresh-token',
  expiry_date: Date.now() + 3600_000,
  scope: 'https://www.googleapis.com/auth/youtube.upload',
  token_type: 'Bearer',
};

describe('getTokenPath', () => {
  const originalEnv = process.env.YT_STUDIO_MCP_TOKEN_PATH;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.YT_STUDIO_MCP_TOKEN_PATH;
    } else {
      process.env.YT_STUDIO_MCP_TOKEN_PATH = originalEnv;
    }
  });

  it('returns default path when no env var set', () => {
    delete process.env.YT_STUDIO_MCP_TOKEN_PATH;
    const result = getTokenPath();
    const expected = path.join(os.homedir(), '.config', 'yt-studio-mcp', 'tokens.json');
    expect(result).toBe(expected);
  });

  it('returns custom path when YT_STUDIO_MCP_TOKEN_PATH is set', () => {
    process.env.YT_STUDIO_MCP_TOKEN_PATH = '/tmp/custom-tokens.json';
    const result = getTokenPath();
    expect(result).toBe('/tmp/custom-tokens.json');
  });
});

describe('loadTokens', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'token-store-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('returns null when token file does not exist', async () => {
    const tokenPath = path.join(tmpDir, 'nonexistent.json');
    const result = await loadTokens(tokenPath);
    expect(result).toBeNull();
  });

  it('returns parsed StoredTokens when file exists with valid JSON', async () => {
    const tokenPath = path.join(tmpDir, 'tokens.json');
    await fs.writeFile(tokenPath, JSON.stringify(SAMPLE_TOKENS), 'utf-8');

    const result = await loadTokens(tokenPath);
    expect(result).toEqual(SAMPLE_TOKENS);
  });

  it('throws on malformed JSON', async () => {
    const tokenPath = path.join(tmpDir, 'tokens.json');
    await fs.writeFile(tokenPath, '{ broken json !!!', 'utf-8');

    await expect(loadTokens(tokenPath)).rejects.toThrow();
  });
});

describe('saveTokens', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'token-store-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('creates parent directories if they do not exist', async () => {
    const tokenPath = path.join(tmpDir, 'nested', 'deep', 'tokens.json');
    await saveTokens(SAMPLE_TOKENS, tokenPath);

    const content = await fs.readFile(tokenPath, 'utf-8');
    expect(JSON.parse(content)).toEqual(SAMPLE_TOKENS);
  });

  it('writes tokens as JSON with all required fields', async () => {
    const tokenPath = path.join(tmpDir, 'tokens.json');
    await saveTokens(SAMPLE_TOKENS, tokenPath);

    const content = await fs.readFile(tokenPath, 'utf-8');
    const parsed = JSON.parse(content);
    expect(parsed.access_token).toBe(SAMPLE_TOKENS.access_token);
    expect(parsed.refresh_token).toBe(SAMPLE_TOKENS.refresh_token);
    expect(parsed.expiry_date).toBe(SAMPLE_TOKENS.expiry_date);
    expect(parsed.scope).toBe(SAMPLE_TOKENS.scope);
    expect(parsed.token_type).toBe(SAMPLE_TOKENS.token_type);
  });

  it('overwrites existing token file', async () => {
    const tokenPath = path.join(tmpDir, 'tokens.json');
    await saveTokens(SAMPLE_TOKENS, tokenPath);

    const updatedTokens: StoredTokens = {
      ...SAMPLE_TOKENS,
      access_token: 'ya29.updated-token',
    };
    await saveTokens(updatedTokens, tokenPath);

    const content = await fs.readFile(tokenPath, 'utf-8');
    const parsed = JSON.parse(content);
    expect(parsed.access_token).toBe('ya29.updated-token');
  });
});

describe('deleteTokens', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'token-store-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('removes the token file', async () => {
    const tokenPath = path.join(tmpDir, 'tokens.json');
    await fs.writeFile(tokenPath, JSON.stringify(SAMPLE_TOKENS), 'utf-8');

    await deleteTokens(tokenPath);

    await expect(fs.access(tokenPath)).rejects.toThrow();
  });

  it('does not throw if file does not exist', async () => {
    const tokenPath = path.join(tmpDir, 'nonexistent.json');
    await expect(deleteTokens(tokenPath)).resolves.toBeUndefined();
  });
});

describe('token round-trip', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'token-store-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('save then load returns identical tokens', async () => {
    const tokenPath = path.join(tmpDir, 'tokens.json');
    await saveTokens(SAMPLE_TOKENS, tokenPath);
    const loaded = await loadTokens(tokenPath);
    expect(loaded).toEqual(SAMPLE_TOKENS);
  });
});

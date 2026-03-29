import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import type { StoredTokens } from './types.js';

/**
 * Returns the path to the token file.
 * Uses YT_STUDIO_MCP_TOKEN_PATH env var if set, otherwise defaults to
 * ~/.config/yt-studio-mcp/tokens.json
 */
export function getTokenPath(): string {
  return (
    process.env.YT_STUDIO_MCP_TOKEN_PATH ??
    path.join(os.homedir(), '.config', 'yt-studio-mcp', 'tokens.json')
  );
}

/**
 * Load saved OAuth tokens from disk.
 * Returns null if the file does not exist. Throws on malformed JSON.
 */
export async function loadTokens(
  tokenPath?: string,
): Promise<StoredTokens | null> {
  const filePath = tokenPath ?? getTokenPath();
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(content) as StoredTokens;
  } catch (err: unknown) {
    if (isNodeError(err) && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

/**
 * Save OAuth tokens to disk. Creates parent directories if needed.
 */
export async function saveTokens(
  tokens: StoredTokens,
  tokenPath?: string,
): Promise<void> {
  const filePath = tokenPath ?? getTokenPath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(tokens, null, 2), 'utf-8');
}

/**
 * Delete saved OAuth tokens. Does not throw if file does not exist.
 */
export async function deleteTokens(tokenPath?: string): Promise<void> {
  const filePath = tokenPath ?? getTokenPath();
  try {
    await fs.unlink(filePath);
  } catch (err: unknown) {
    if (isNodeError(err) && err.code === 'ENOENT') {
      return;
    }
    throw err;
  }
}

function isNodeError(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err;
}

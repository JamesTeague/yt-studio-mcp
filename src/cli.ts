#!/usr/bin/env node

import 'dotenv/config';

import { runAuthFlow } from './auth/index.js';
import { getAuthenticatedClient } from './auth/oauth-client.js';
import { loadTokens, getTokenPath } from './auth/token-store.js';
import { google } from 'googleapis';

const args = process.argv.slice(2);
const command = args[0];

async function main(): Promise<void> {
  if (command === 'auth') {
    if (args.includes('--status')) {
      await showAuthStatus();
    } else {
      await runAuth();
    }
  } else {
    printUsage();
  }
}

async function runAuth(): Promise<void> {
  console.log('Starting Google OAuth authentication...');

  try {
    await runAuthFlow();
  } catch (err: unknown) {
    handleError(err);
    process.exit(1);
  }

  // Verify the tokens work by making a real API call
  try {
    const client = await getAuthenticatedClient();
    const youtube = google.youtube({ version: 'v3', auth: client });
    const response = await youtube.channels.list({
      part: ['snippet'],
      mine: true,
    });

    const channel = response.data.items?.[0];
    if (channel?.snippet?.title) {
      console.log(`\nAuthenticated as: ${channel.snippet.title}`);
    } else {
      console.log('\nAuthenticated successfully (no channel found).');
    }
  } catch (err: unknown) {
    // Tokens saved but verification failed — still useful
    console.log('\nTokens saved, but channel verification failed.');
    handleError(err);
  }

  console.log(`Tokens saved to: ${getTokenPath()}`);
}

async function showAuthStatus(): Promise<void> {
  const tokens = await loadTokens();

  if (!tokens) {
    console.log('Not authenticated. Run `npx yt-studio-mcp auth`.');
    return;
  }

  const tokenPath = getTokenPath();
  const expiryDate = new Date(tokens.expiry_date);
  const isExpired = tokens.expiry_date < Date.now();

  console.log(`Token path: ${tokenPath}`);
  console.log(`Expires: ${expiryDate.toLocaleString()}`);
  console.log(`Status: ${isExpired ? 'EXPIRED (will auto-refresh on next use)' : 'Valid'}`);
  console.log(`Scopes: ${tokens.scope}`);
}

function printUsage(): void {
  console.log('Usage:');
  console.log('  yt-studio-mcp auth           Authenticate with Google for YouTube API access');
  console.log('  yt-studio-mcp auth --status   Check authentication status');
}

function handleError(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);

  if (message.includes('GOOGLE_CLIENT_ID') || message.includes('GOOGLE_CLIENT_SECRET')) {
    console.error(`\nError: ${message}`);
    console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in your .env file.');
  } else if (message.includes('ENOTFOUND') || message.includes('ENETUNREACH')) {
    console.error('\nError: Network error — check your internet connection.');
    console.error(message);
  } else {
    console.error(`\nError: ${message}`);
  }
}

main().catch((err: unknown) => {
  console.error('Unexpected error:', err);
  process.exit(1);
});

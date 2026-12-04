import { app, safeStorage, shell } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { getSecret } from './secrets';

const AUTH_URL = 'https://slack.com/oauth/v2/authorize';
const TOKEN_URL = 'https://slack.com/api/oauth.v2.access';
/**
 * Fixed loopback port: Slack only accepts redirect URLs registered on the app
 * (OAuth & Permissions -> Redirect URLs).
 */
const CALLBACK_PORT = 47616;
const CALLBACK_PATH = '/slack/callback';
const REDIRECT_URI = `http://127.0.0.1:${CALLBACK_PORT}${CALLBACK_PATH}`;
/** User scopes needed by slack.ts. */
const USER_SCOPES = [
  'search:read',
  'users:read',
  'channels:read',
  'groups:read',
  'channels:history',
  'groups:history',
  'im:read',
  'im:history',
  'mpim:read',
  'mpim:history',
  'reactions:read',
];

const tokenFile = () => path.join(app.getPath('userData'), 'slack-token.bin');

async function loadToken(): Promise<string | null> {
  try {
    const raw = await fs.promises.readFile(tokenFile());
    const json = (await safeStorage.isAsyncEncryptionAvailable())
      ? (await safeStorage.decryptStringAsync(raw)).result
      : raw.toString('utf8');
    return (JSON.parse(json) as { token?: string }).token || null;
  } catch {
    return null;
  }
}

async function saveToken(token: string) {
  const json = JSON.stringify({ token });
  const data = (await safeStorage.isAsyncEncryptionAvailable())
    ? await safeStorage.encryptStringAsync(json)
    : Buffer.from(json, 'utf8');
  await fs.promises.writeFile(tokenFile(), data, { mode: 0o600 });
}

/** The user token obtained through the OAuth consent flow, if connected. */
export async function getToken(): Promise<string | undefined> {
  return (await loadToken()) ?? undefined;
}

export async function isConnected(): Promise<boolean> {
  return (await getToken()) !== undefined;
}

/** Forgets the stored OAuth token. */
export function disconnect() {
  fs.rmSync(tokenFile(), { force: true });
}

/** Opens the system browser for consent and stores the resulting user token. */
export async function connect(): Promise<void> {
  const clientId = await getSecret('WORK_DIARY_SLACK_CLIENT_ID');
  const clientSecret = await getSecret('WORK_DIARY_SLACK_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    throw new Error(
      'Missing Slack client ID / secret. Set WORK_DIARY_SLACK_CLIENT_ID / WORK_DIARY_SLACK_CLIENT_SECRET or add them in Settings.',
    );
  }
  const state = randomBytes(16).toString('hex');

  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) =>
      reject(
        e.code === 'EADDRINUSE'
          ? new Error(
              `Port ${CALLBACK_PORT} is in use; it is needed for the Slack sign-in callback.`,
            )
          : e,
      ),
    );
    server.listen(CALLBACK_PORT, '127.0.0.1', () => resolve());
  });

  try {
    const code = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('Slack sign-in timed out.')),
        5 * 60 * 1000,
      );
      server.on('request', (req, res) => {
        const url = new URL(req.url ?? '/', REDIRECT_URI);
        const error = url.searchParams.get('error');
        const got = url.searchParams.get('code');
        if (url.pathname !== CALLBACK_PATH || (!error && !got)) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<p>You can close this tab and return to Work Diary.</p>');
        clearTimeout(timeout);
        if (error) reject(new Error(`Slack sign-in failed: ${error}`));
        else if (url.searchParams.get('state') !== state)
          reject(new Error('Slack sign-in state mismatch.'));
        else resolve(got!);
      });

      const authUrl = new URL(AUTH_URL);
      authUrl.search = new URLSearchParams({
        client_id: clientId,
        user_scope: USER_SCOPES.join(','),
        redirect_uri: REDIRECT_URI,
        state,
      }).toString();
      void shell.openExternal(authUrl.toString());
    });

    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: REDIRECT_URI,
      }),
    });
    if (!res.ok) {
      throw new Error(
        `Slack token request failed: ${res.status} ${await res.text()}`,
      );
    }
    const json = (await res.json()) as {
      ok: boolean;
      error?: string;
      authed_user?: { access_token?: string };
    };
    if (!json.ok) throw new Error(`Slack oauth.v2.access error: ${json.error}`);
    const token = json.authed_user?.access_token;
    if (!token) {
      throw new Error(
        'Slack did not return a user token. Check that the app requests user scopes.',
      );
    }
    await saveToken(token);
  } finally {
    server.close();
  }
}

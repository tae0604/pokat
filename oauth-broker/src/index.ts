export type OAuthProviderId =
  | 'google'
  | 'microsoft'
  | 'github'
  | 'discord'
  | 'notion'
  | 'slack'
  | 'todoist';

export type OAuthPluginId =
  | 'email'
  | 'outlook'
  | 'calendar'
  | 'gdrive'
  | 'github'
  | 'discord'
  | 'notion'
  | 'slack'
  | 'todoist';

export interface Env {
  ALLOWED_LOOPBACK_PORTS_MIN?: string;
  ALLOWED_LOOPBACK_PORTS_MAX?: string;
  BROKER_HMAC_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  MICROSOFT_CLIENT_ID?: string;
  MICROSOFT_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  NOTION_CLIENT_ID?: string;
  NOTION_CLIENT_SECRET?: string;
  SLACK_CLIENT_ID?: string;
  SLACK_CLIENT_SECRET?: string;
  TODOIST_CLIENT_ID?: string;
  TODOIST_CLIENT_SECRET?: string;
}

interface StatePayload {
  kind: 'state';
  provider: OAuthProviderId;
  plugin: OAuthPluginId;
  port: number;
  nonce: string;
  code_challenge: string;
  exp: number;
}

interface TicketPayload {
  kind: 'ticket';
  provider: OAuthProviderId;
  plugin: OAuthPluginId;
  code: string;
  code_challenge: string;
  redirect_uri: string;
  exp: number;
}

interface AccountInfo {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  workspaceName?: string;
  extra?: Record<string, string>;
}

const VALID_PROVIDERS: ReadonlySet<OAuthProviderId> = new Set([
  'google',
  'microsoft',
  'github',
  'discord',
  'notion',
  'slack',
  'todoist',
]);

const VALID_PLUGINS: ReadonlySet<OAuthPluginId> = new Set([
  'email',
  'outlook',
  'calendar',
  'gdrive',
  'github',
  'discord',
  'notion',
  'slack',
  'todoist',
]);

const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;
const MAX_JSON_BYTES = 16_384;
const STATE_TTL_SEC = 600;
const TICKET_TTL_SEC = 120;

const PROVIDER_LABELS: Record<OAuthProviderId, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  github: 'GitHub',
  discord: 'Discord',
  notion: 'Notion',
  slack: 'Slack',
  todoist: 'Todoist',
};

function logEvent(level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>): void {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level,
      service: 'pokat-oauth-broker',
      event,
      ...(meta ?? {}),
    }),
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function stringToBase64Url(str: string): string {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

function base64UrlToString(b64: string): string {
  return new TextDecoder().decode(base64UrlToBytes(b64));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function importHmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  const keyBytes = new TextEncoder().encode(secret);
  return crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );
}

export async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    toArrayBuffer(new TextEncoder().encode(input)),
  );
  return bytesToBase64Url(new Uint8Array(digest));
}

async function constantTimeEqualText(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', toArrayBuffer(enc.encode(a))),
    crypto.subtle.digest('SHA-256', toArrayBuffer(enc.encode(b))),
  ]);
  const ba = new Uint8Array(da);
  const bb = new Uint8Array(db);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

export async function signPayload(payload: object, secret: string): Promise<string> {
  const body = stringToBase64Url(JSON.stringify(payload));
  const key = await importHmacKey(secret, 'sign');
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    toArrayBuffer(new TextEncoder().encode(body)),
  );
  return `${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyPayload<T extends { exp: number }>(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<T | null> {
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const body = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  if (!body || !sigB64) return null;
  try {
    const key = await importHmacKey(secret, 'verify');
    const sigBytes = base64UrlToBytes(sigB64);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      toArrayBuffer(sigBytes),
      toArrayBuffer(new TextEncoder().encode(body)),
    );
    if (!valid) return null;
    const parsed = JSON.parse(base64UrlToString(body)) as T;
    if (typeof parsed.exp !== 'number' || parsed.exp < nowSec) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getProviderCredentials(
  env: Env,
  provider: OAuthProviderId,
): { clientId: string; clientSecret: string } {
  switch (provider) {
    case 'google':
      return {
        clientId: (env.GOOGLE_CLIENT_ID ?? '').trim(),
        clientSecret: (env.GOOGLE_CLIENT_SECRET ?? '').trim(),
      };
    case 'microsoft':
      return {
        clientId: (env.MICROSOFT_CLIENT_ID ?? '').trim(),
        clientSecret: (env.MICROSOFT_CLIENT_SECRET ?? '').trim(),
      };
    case 'github':
      return {
        clientId: (env.GITHUB_CLIENT_ID ?? '').trim(),
        clientSecret: (env.GITHUB_CLIENT_SECRET ?? '').trim(),
      };
    case 'discord':
      return {
        clientId: (env.DISCORD_CLIENT_ID ?? '').trim(),
        clientSecret: (env.DISCORD_CLIENT_SECRET ?? '').trim(),
      };
    case 'notion':
      return {
        clientId: (env.NOTION_CLIENT_ID ?? '').trim(),
        clientSecret: (env.NOTION_CLIENT_SECRET ?? '').trim(),
      };
    case 'slack':
      return {
        clientId: (env.SLACK_CLIENT_ID ?? '').trim(),
        clientSecret: (env.SLACK_CLIENT_SECRET ?? '').trim(),
      };
    case 'todoist':
      return {
        clientId: (env.TODOIST_CLIENT_ID ?? '').trim(),
        clientSecret: (env.TODOIST_CLIENT_SECRET ?? '').trim(),
      };
  }
}

function googleScopesForPlugin(plugin: OAuthPluginId): string {
  switch (plugin) {
    case 'email':
      return [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/gmail.modify',
        'https://www.googleapis.com/auth/gmail.send',
      ].join(' ');
    case 'calendar':
      return [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/calendar',
      ].join(' ');
    case 'gdrive':
      return [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/drive.readonly',
        'https://www.googleapis.com/auth/drive.file',
      ].join(' ');
    default:
      return 'openid email profile';
  }
}

export function buildAuthorizeUrl(opts: {
  provider: OAuthProviderId;
  plugin: OAuthPluginId;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const { provider, plugin, clientId, redirectUri, state, codeChallenge } = opts;
  switch (provider) {
    case 'google': {
      const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', googleScopesForPlugin(plugin));
      u.searchParams.set('access_type', 'offline');
      u.searchParams.set('prompt', 'consent select_account');
      u.searchParams.set('include_granted_scopes', 'true');
      u.searchParams.set('state', state);
      u.searchParams.set('code_challenge', codeChallenge);
      u.searchParams.set('code_challenge_method', 'S256');
      return u.toString();
    }
    case 'microsoft': {
      const u = new URL('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('response_mode', 'query');
      u.searchParams.set(
        'scope',
        'offline_access openid profile email User.Read Mail.ReadWrite Mail.Send Calendars.ReadWrite',
      );
      u.searchParams.set('state', state);
      u.searchParams.set('code_challenge', codeChallenge);
      u.searchParams.set('code_challenge_method', 'S256');
      return u.toString();
    }
    case 'github': {
      const u = new URL('https://github.com/login/oauth/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('scope', 'read:user user:email notifications repo');
      u.searchParams.set('state', state);
      return u.toString();
    }
    case 'discord': {
      const u = new URL('https://discord.com/oauth2/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', 'identify webhook.incoming');
      u.searchParams.set('state', state);
      return u.toString();
    }
    case 'notion': {
      const u = new URL('https://api.notion.com/v1/oauth/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('owner', 'user');
      u.searchParams.set('state', state);
      return u.toString();
    }
    case 'slack': {
      const u = new URL('https://slack.com/oauth/v2/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('redirect_uri', redirectUri);
      u.searchParams.set('scope', 'channels:read,channels:history,chat:write,users:read');
      u.searchParams.set('state', state);
      return u.toString();
    }
    case 'todoist': {
      const u = new URL('https://todoist.com/oauth/authorize');
      u.searchParams.set('client_id', clientId);
      u.searchParams.set('scope', 'data:read_write');
      u.searchParams.set('state', state);
      return u.toString();
    }
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlResponse(status: number, title: string, message: string): Response {
  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: Canvas; color: CanvasText; padding: 24px;
    }
    .card {
      max-width: 420px; width: 100%; border: 1px solid rgba(127,127,127,.28);
      border-radius: 16px; padding: 28px; text-align: center;
    }
    h1 { margin: 0 0 10px; font-size: 18px; }
    p { margin: 0; font-size: 14px; line-height: 1.55; opacity: .82; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function jsonResponse(status: number, data: Record<string, unknown>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

async function readBoundedJson(request: Request): Promise<Record<string, unknown> | null> {
  const contentLength = request.headers.get('content-length');
  if (contentLength && Number(contentLength) > MAX_JSON_BYTES) {
    return null;
  }
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_JSON_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(merged)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parsePortRange(env: Env): { min: number; max: number } {
  const minRaw = Number(env.ALLOWED_LOOPBACK_PORTS_MIN ?? '1024');
  const maxRaw = Number(env.ALLOWED_LOOPBACK_PORTS_MAX ?? '65535');
  const min = Number.isInteger(minRaw) && minRaw >= 1024 && minRaw <= 65535 ? minRaw : 1024;
  const max = Number.isInteger(maxRaw) && maxRaw >= min && maxRaw <= 65535 ? maxRaw : 65535;
  return { min, max };
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function asObject(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

async function fetchJsonSafe(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetcher(url, init);
  let data: Record<string, unknown> = {};
  try {
    const text = await res.text();
    if (text.length <= 262_144) {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    }
  } catch {
    data = {};
  }
  return { ok: res.ok, status: res.status, data };
}

async function exchangeWithProvider(
  provider: OAuthProviderId,
  creds: { clientId: string; clientSecret: string },
  code: string,
  redirectUri: string,
  codeVerifier: string,
  fetcher: typeof fetch,
): Promise<{
  ok: boolean;
  error?: string;
  accessToken: string;
  refreshToken: string;
  expiresIn: number | null;
  scope: string;
  account: AccountInfo;
}> {
  let tokenRes: { ok: boolean; status: number; data: Record<string, unknown> };

  if (provider === 'google') {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: creds.clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    });
    if (creds.clientSecret) body.set('client_secret', creds.clientSecret);
    tokenRes = await fetchJsonSafe(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  } else if (provider === 'microsoft') {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: creds.clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    });
    if (creds.clientSecret) body.set('client_secret', creds.clientSecret);
    tokenRes = await fetchJsonSafe(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  } else if (provider === 'github') {
    tokenRes = await fetchJsonSafe(
      'https://github.com/login/oauth/access_token',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
      },
      fetcher,
    );
  } else if (provider === 'discord') {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      redirect_uri: redirectUri,
    });
    tokenRes = await fetchJsonSafe(
      'https://discord.com/api/oauth2/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  } else if (provider === 'notion') {
    const basic = btoa(`${creds.clientId}:${creds.clientSecret}`);
    tokenRes = await fetchJsonSafe(
      'https://api.notion.com/v1/oauth/token',
      {
        method: 'POST',
        headers: {
          authorization: `Basic ${basic}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
        }),
      },
      fetcher,
    );
  } else if (provider === 'slack') {
    const body = new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      redirect_uri: redirectUri,
    });
    tokenRes = await fetchJsonSafe(
      'https://slack.com/api/oauth.v2.access',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  } else {
    const body = new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
    });
    tokenRes = await fetchJsonSafe(
      'https://todoist.com/oauth/access_token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  }

  const rawData = tokenRes.data;
  const providerErr = asString(rawData.error_description) || asString(rawData.error);
  const accessToken = asString(rawData.access_token);
  const slackFailed = provider === 'slack' && rawData.ok === false;

  if (!tokenRes.ok || slackFailed || !accessToken) {
    return {
      ok: false,
      error: providerErr || `토큰 교환 실패 (HTTP ${tokenRes.status})`,
      accessToken: '',
      refreshToken: '',
      expiresIn: null,
      scope: '',
      account: { id: '', email: '', displayName: '' },
    };
  }

  const refreshToken = asString(rawData.refresh_token);
  const expiresIn =
    typeof rawData.expires_in === 'number' && Number.isFinite(rawData.expires_in)
      ? Math.round(rawData.expires_in)
      : null;
  const scope = asString(rawData.scope);
  const account = await fetchAccountInfo(provider, accessToken, rawData, fetcher);

  return {
    ok: true,
    accessToken,
    refreshToken,
    expiresIn,
    scope,
    account,
  };
}

async function fetchAccountInfo(
  provider: OAuthProviderId,
  accessToken: string,
  tokenData: Record<string, unknown>,
  fetcher: typeof fetch,
): Promise<AccountInfo> {
  if (provider === 'google') {
    const res = await fetchJsonSafe(
      'https://www.googleapis.com/oauth2/v3/userinfo',
      { headers: { authorization: `Bearer ${accessToken}` } },
      fetcher,
    );
    const email = asString(res.data.email);
    const name = asString(res.data.name);
    const pic = asString(res.data.picture);
    return {
      id: asString(res.data.sub) || email || 'google_user',
      email,
      displayName: name || email || 'Google 계정',
      avatarUrl: pic || undefined,
    };
  }

  if (provider === 'microsoft') {
    const res = await fetchJsonSafe(
      'https://graph.microsoft.com/v1.0/me',
      { headers: { authorization: `Bearer ${accessToken}` } },
      fetcher,
    );
    const email = asString(res.data.mail) || asString(res.data.userPrincipalName);
    const name = asString(res.data.displayName);
    return {
      id: asString(res.data.id) || email || 'microsoft_user',
      email,
      displayName: name || email || 'Microsoft 계정',
    };
  }

  if (provider === 'github') {
    const res = await fetchJsonSafe(
      'https://api.github.com/user',
      {
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: 'application/vnd.github+json',
          'user-agent': 'Pokat-OAuth-Broker',
        },
      },
      fetcher,
    );
    const login = asString(res.data.login);
    return {
      id: String(res.data.id ?? login ?? 'github_user'),
      email: asString(res.data.email),
      displayName: login || 'GitHub',
      avatarUrl: asString(res.data.avatar_url) || undefined,
    };
  }

  if (provider === 'discord') {
    const wh = asObject(tokenData.webhook);
    const extra: Record<string, string> = {};
    const whUrl = asString(wh.url);
    const whChannel = asString(wh.channel_id);
    const whGuild = asString(wh.guild_id);
    const whName = asString(wh.name);
    if (whUrl) extra.webhookUrl = whUrl;
    if (whChannel) extra.channelId = whChannel;
    if (whGuild) extra.guildId = whGuild;
    if (whName) extra.webhookName = whName;

    const res = await fetchJsonSafe(
      'https://discord.com/api/v10/users/@me',
      { headers: { authorization: `Bearer ${accessToken}` } },
      fetcher,
    );
    const username = asString(res.data.global_name) || asString(res.data.username);
    return {
      id: asString(res.data.id) || whChannel || 'discord_user',
      email: asString(res.data.email),
      displayName: username || whName || 'Discord',
      workspaceName: whName || undefined,
      extra: Object.keys(extra).length > 0 ? extra : undefined,
    };
  }

  if (provider === 'notion') {
    const owner = asObject(tokenData.owner);
    const user = asObject(owner.user);
    const person = asObject(user.person);
    const wsName = asString(tokenData.workspace_name);
    const wsId = asString(tokenData.workspace_id);
    const botId = asString(tokenData.bot_id);
    return {
      id: botId || wsId || 'notion_workspace',
      email: asString(person.email),
      displayName: asString(user.name) || wsName || 'Notion',
      workspaceName: wsName || undefined,
      extra: wsId ? { workspaceId: wsId } : undefined,
    };
  }

  if (provider === 'slack') {
    const team = asObject(tokenData.team);
    const authedUser = asObject(tokenData.authed_user);
    const teamName = asString(team.name);
    const teamId = asString(team.id);
    return {
      id: asString(authedUser.id) || teamId || 'slack_team',
      email: '',
      displayName: teamName || 'Slack',
      workspaceName: teamName || undefined,
      extra: teamId ? { teamId } : undefined,
    };
  }

  const res = await fetchJsonSafe(
    'https://api.todoist.com/rest/v2/projects',
    { headers: { authorization: `Bearer ${accessToken}` } },
    fetcher,
  );
  void res;
  return {
    id: 'todoist_user',
    email: '',
    displayName: 'Todoist',
  };
}

async function refreshWithProvider(
  provider: OAuthProviderId,
  creds: { clientId: string; clientSecret: string },
  refreshToken: string,
  fetcher: typeof fetch,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  if (provider === 'google') {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.clientId,
      refresh_token: refreshToken,
    });
    if (creds.clientSecret) body.set('client_secret', creds.clientSecret);
    return fetchJsonSafe(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  }
  if (provider === 'microsoft') {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.clientId,
      refresh_token: refreshToken,
    });
    if (creds.clientSecret) body.set('client_secret', creds.clientSecret);
    return fetchJsonSafe(
      'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  }
  if (provider === 'discord') {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: refreshToken,
    });
    return fetchJsonSafe(
      'https://discord.com/api/oauth2/token',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  }
  if (provider === 'slack') {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: refreshToken,
    });
    return fetchJsonSafe(
      'https://slack.com/api/oauth.v2.access',
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      fetcher,
    );
  }
  return { ok: false, status: 400, data: { error: 'refresh_not_supported' } };
}

export async function handleRequest(
  request: Request,
  env: Env,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === 'GET' && path === '/health') {
    return jsonResponse(200, {
      ok: true,
      service: 'pokat-oauth-broker',
      version: '1.0.0',
    });
  }

  if (method === 'GET' && path === '/oauth/providers') {
    const hasKey = Boolean((env.BROKER_HMAC_KEY ?? '').trim());
    const providers: Record<OAuthProviderId, boolean> = {
      google: hasKey && Boolean(getProviderCredentials(env, 'google').clientId),
      microsoft: hasKey && Boolean(getProviderCredentials(env, 'microsoft').clientId),
      github: hasKey && Boolean(getProviderCredentials(env, 'github').clientId),
      discord: hasKey && Boolean(getProviderCredentials(env, 'discord').clientId),
      notion: hasKey && Boolean(getProviderCredentials(env, 'notion').clientId),
      slack: hasKey && Boolean(getProviderCredentials(env, 'slack').clientId),
      todoist: hasKey && Boolean(getProviderCredentials(env, 'todoist').clientId),
    };
    return jsonResponse(200, { ok: true, providers });
  }

  if (method === 'GET' && path === '/oauth/start') {
    const providerRaw = url.searchParams.get('provider') ?? '';
    const pluginRaw = url.searchParams.get('plugin') ?? '';
    const portRaw = Number(url.searchParams.get('port') ?? '');
    const nonce = url.searchParams.get('nonce') ?? '';
    const codeChallenge = url.searchParams.get('code_challenge') ?? '';

    if (!VALID_PROVIDERS.has(providerRaw as OAuthProviderId)) {
      return htmlResponse(400, '잘못된 요청', '지원하지 않는 로그인 서비스입니다.');
    }
    const provider = providerRaw as OAuthProviderId;

    if (!VALID_PLUGINS.has(pluginRaw as OAuthPluginId)) {
      return htmlResponse(400, '잘못된 요청', '지원하지 않는 플러그인 항목입니다.');
    }
    const plugin = pluginRaw as OAuthPluginId;

    const { min, max } = parsePortRange(env);
    if (!Number.isInteger(portRaw) || portRaw < min || portRaw > max) {
      return htmlResponse(400, '잘못된 포트', '로컬 콜백 포트 값이 허용 범위를 벗어났습니다.');
    }
    if (!NONCE_RE.test(nonce)) {
      return htmlResponse(400, '잘못된 요청', '보안 nonce 값이 올바르지 않습니다.');
    }
    if (!CHALLENGE_RE.test(codeChallenge)) {
      return htmlResponse(400, '잘못된 요청', 'PKCE code_challenge 값이 올바르지 않습니다.');
    }

    const hmacKey = (env.BROKER_HMAC_KEY ?? '').trim();
    const creds = getProviderCredentials(env, provider);
    if (!hmacKey || !creds.clientId) {
      logEvent('warn', 'oauth_start_unconfigured', { provider, plugin });
      return htmlResponse(
        503,
        '서버 설정 필요',
        `${PROVIDER_LABELS[provider]} OAuth 앱 정보가 아직 중계 서버에 등록되지 않았습니다. Cloudflare Secret 설정 후 다시 시도하세요.`,
      );
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const statePayload: StatePayload = {
      kind: 'state',
      provider,
      plugin,
      port: portRaw,
      nonce,
      code_challenge: codeChallenge,
      exp: nowSec + STATE_TTL_SEC,
    };
    const state = await signPayload(statePayload, hmacKey);
    const redirectUri = `${url.origin}/oauth/callback/${provider}`;
    const authUrl = buildAuthorizeUrl({
      provider,
      plugin,
      clientId: creds.clientId,
      redirectUri,
      state,
      codeChallenge,
    });
    logEvent('info', 'oauth_start_redirect', { provider, plugin });
    return Response.redirect(authUrl, 302);
  }

  const cbMatch = /^\/oauth\/callback\/([a-z]+)$/.exec(path);
  if (method === 'GET' && cbMatch) {
    const providerRaw = cbMatch[1];
    if (!VALID_PROVIDERS.has(providerRaw as OAuthProviderId)) {
      return htmlResponse(400, '잘못된 요청', '알 수 없는 콜백 경로입니다.');
    }
    const provider = providerRaw as OAuthProviderId;
    const hmacKey = (env.BROKER_HMAC_KEY ?? '').trim();
    if (!hmacKey) {
      return htmlResponse(503, '서버 설정 필요', 'BROKER_HMAC_KEY가 설정되지 않았습니다.');
    }
    const stateToken = url.searchParams.get('state') ?? '';
    const state = await verifyPayload<StatePayload>(stateToken, hmacKey);
    if (!state || state.kind !== 'state' || state.provider !== provider) {
      logEvent('warn', 'oauth_callback_invalid_state', { provider });
      return htmlResponse(
        400,
        '인증 만료',
        '로그인 요청이 만료되었거나 올바르지 않습니다. Pokat에서 다시 로그인해 주세요.',
      );
    }

    const loopbackUrl = new URL(`http://127.0.0.1:${state.port}/callback`);
    loopbackUrl.searchParams.set('nonce', state.nonce);

    const err = url.searchParams.get('error');
    if (err) {
      const desc = url.searchParams.get('error_description') ?? err;
      loopbackUrl.searchParams.set('error', err);
      loopbackUrl.searchParams.set('error_description', desc);
      logEvent('info', 'oauth_callback_provider_error', { provider, error: err });
      return Response.redirect(loopbackUrl.toString(), 302);
    }

    const code = url.searchParams.get('code') ?? '';
    if (!code) {
      loopbackUrl.searchParams.set('error', 'missing_code');
      loopbackUrl.searchParams.set('error_description', '인증 코드가 전달되지 않았습니다.');
      return Response.redirect(loopbackUrl.toString(), 302);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const ticketPayload: TicketPayload = {
      kind: 'ticket',
      provider,
      plugin: state.plugin,
      code,
      code_challenge: state.code_challenge,
      redirect_uri: `${url.origin}/oauth/callback/${provider}`,
      exp: nowSec + TICKET_TTL_SEC,
    };
    const ticket = await signPayload(ticketPayload, hmacKey);
    loopbackUrl.searchParams.set('ticket', ticket);
    logEvent('info', 'oauth_callback_ticket_issued', { provider, plugin: state.plugin });
    return Response.redirect(loopbackUrl.toString(), 302);
  }

  if (method === 'POST' && path === '/oauth/exchange') {
    const hmacKey = (env.BROKER_HMAC_KEY ?? '').trim();
    if (!hmacKey) {
      return jsonResponse(503, { ok: false, error: 'BROKER_HMAC_KEY가 설정되지 않았습니다.' });
    }
    const body = await readBoundedJson(request);
    if (!body) {
      return jsonResponse(400, { ok: false, error: '올바른 JSON 요청이 아닙니다.' });
    }
    const ticketRaw = asString(body.ticket);
    const codeVerifier = asString(body.code_verifier);
    if (!ticketRaw || codeVerifier.length < 43 || codeVerifier.length > 128) {
      return jsonResponse(400, { ok: false, error: 'ticket 또는 code_verifier가 올바르지 않습니다.' });
    }

    const ticket = await verifyPayload<TicketPayload>(ticketRaw, hmacKey);
    if (!ticket || ticket.kind !== 'ticket') {
      logEvent('warn', 'oauth_exchange_invalid_ticket');
      return jsonResponse(401, { ok: false, error: '인증 티켓이 만료되었거나 유효하지 않습니다.' });
    }

    const computedChallenge = await sha256Base64Url(codeVerifier);
    const pkceOk = await constantTimeEqualText(computedChallenge, ticket.code_challenge);
    if (!pkceOk) {
      logEvent('warn', 'oauth_exchange_pkce_mismatch', { provider: ticket.provider });
      return jsonResponse(401, { ok: false, error: 'PKCE 검증에 실패했습니다.' });
    }

    const creds = getProviderCredentials(env, ticket.provider);
    if (!creds.clientId) {
      return jsonResponse(503, { ok: false, error: '해당 서비스의 Client ID가 설정되지 않았습니다.' });
    }

    const exchanged = await exchangeWithProvider(
      ticket.provider,
      creds,
      ticket.code,
      ticket.redirect_uri,
      codeVerifier,
      fetcher,
    );
    if (!exchanged.ok) {
      logEvent('warn', 'oauth_exchange_provider_failed', {
        provider: ticket.provider,
        plugin: ticket.plugin,
      });
      return jsonResponse(502, { ok: false, error: exchanged.error ?? '토큰 교환에 실패했습니다.' });
    }

    logEvent('info', 'oauth_exchange_success', {
      provider: ticket.provider,
      plugin: ticket.plugin,
    });
    return jsonResponse(200, {
      ok: true,
      provider: ticket.provider,
      plugin: ticket.plugin,
      accessToken: exchanged.accessToken,
      refreshToken: exchanged.refreshToken,
      expiresIn: exchanged.expiresIn,
      scope: exchanged.scope,
      account: exchanged.account,
    });
  }

  if (method === 'POST' && path === '/oauth/refresh') {
    const body = await readBoundedJson(request);
    if (!body) {
      return jsonResponse(400, { ok: false, error: '올바른 JSON 요청이 아닙니다.' });
    }
    const providerRaw = asString(body.provider);
    const refreshToken = asString(body.refreshToken);
    if (!VALID_PROVIDERS.has(providerRaw as OAuthProviderId) || !refreshToken) {
      return jsonResponse(400, { ok: false, error: 'provider 또는 refreshToken이 비어 있습니다.' });
    }
    const provider = providerRaw as OAuthProviderId;
    const creds = getProviderCredentials(env, provider);
    if (!creds.clientId) {
      return jsonResponse(503, { ok: false, error: '해당 서비스의 Client ID가 설정되지 않았습니다.' });
    }
    const refreshed = await refreshWithProvider(provider, creds, refreshToken, fetcher);
    const accessToken = asString(refreshed.data.access_token);
    if (!refreshed.ok || !accessToken) {
      logEvent('warn', 'oauth_refresh_failed', { provider, status: refreshed.status });
      return jsonResponse(502, {
        ok: false,
        error: asString(refreshed.data.error_description) || asString(refreshed.data.error) || '토큰 갱신 실패',
      });
    }
    logEvent('info', 'oauth_refresh_success', { provider });
    return jsonResponse(200, {
      ok: true,
      accessToken,
      refreshToken: asString(refreshed.data.refresh_token) || undefined,
      expiresIn:
        typeof refreshed.data.expires_in === 'number' && Number.isFinite(refreshed.data.expires_in)
          ? Math.round(refreshed.data.expires_in)
          : undefined,
      scope: asString(refreshed.data.scope) || undefined,
    });
  }

  return jsonResponse(404, { ok: false, error: 'Not Found' });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      logEvent('error', 'unhandled_exception', {
        message: err instanceof Error ? err.message : 'unknown',
      });
      return jsonResponse(500, { ok: false, error: 'Internal Server Error' });
    }
  },
} satisfies ExportedHandler<Env>;

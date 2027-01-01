import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAuthorizeUrl,
  handleRequest,
  sha256Base64Url,
  signPayload,
  verifyPayload,
} from '../src/index.ts';

const TEST_ENV = {
  BROKER_HMAC_KEY: 'test-hmac-secret-key-for-unit-tests-0123456789',
  GOOGLE_CLIENT_ID: 'google-client-id-123.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'google-secret-abc',
  MICROSOFT_CLIENT_ID: 'ms-client-id-123',
  MICROSOFT_CLIENT_SECRET: 'ms-secret-abc',
  GITHUB_CLIENT_ID: 'gh-client-id-123',
  GITHUB_CLIENT_SECRET: 'gh-secret-abc',
  DISCORD_CLIENT_ID: 'dc-client-id-123',
  DISCORD_CLIENT_SECRET: 'dc-secret-abc',
  NOTION_CLIENT_ID: 'nt-client-id-123',
  NOTION_CLIENT_SECRET: 'nt-secret-abc',
  SLACK_CLIENT_ID: 'sl-client-id-123',
  SLACK_CLIENT_SECRET: 'sl-secret-abc',
  TODOIST_CLIENT_ID: 'td-client-id-123',
  TODOIST_CLIENT_SECRET: 'td-secret-abc',
};

const TEST_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const TEST_NONCE = 'nonce_abcdef0123456789_xyz';

test('HMAC signPayload and verifyPayload roundtrip, tamper, and expiry', async () => {
  const now = Math.floor(Date.now() / 1000);
  const tok = await signPayload({ kind: 'state', exp: now + 60, msg: 'ok' }, TEST_ENV.BROKER_HMAC_KEY);
  const ok = await verifyPayload(tok, TEST_ENV.BROKER_HMAC_KEY, now);
  assert.equal(ok?.msg, 'ok');

  const tampered = tok.slice(0, -1) + (tok.endsWith('a') ? 'b' : 'a');
  assert.equal(await verifyPayload(tampered, TEST_ENV.BROKER_HMAC_KEY, now), null);
  assert.equal(await verifyPayload(tok, 'wrong-key', now), null);
  assert.equal(await verifyPayload(tok, TEST_ENV.BROKER_HMAC_KEY, now + 120), null);
});

test('PKCE SHA-256 S256 matches RFC 7636 test vector', async () => {
  const challenge = await sha256Base64Url(TEST_VERIFIER);
  assert.equal(challenge, 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('health and providers endpoints never leak secrets', async () => {
  const h = await handleRequest(new Request('https://broker.example/health'), TEST_ENV);
  assert.equal(h.status, 200);
  const hJson = await h.json();
  assert.equal(hJson.ok, true);

  const p = await handleRequest(new Request('https://broker.example/oauth/providers'), TEST_ENV);
  assert.equal(p.status, 200);
  const text = await p.text();
  assert.equal(text.includes('google-secret-abc'), false);
  assert.equal(text.includes('test-hmac-secret'), false);
  const pJson = JSON.parse(text);
  assert.equal(pJson.providers.google, true);
  assert.equal(pJson.providers.notion, true);
  assert.equal(pJson.providers.slack, true);
});

test('buildAuthorizeUrl creates valid URLs for all 7 providers and Google plugins', () => {
  const gEmail = new URL(
    buildAuthorizeUrl({
      provider: 'google',
      plugin: 'email',
      clientId: 'cid',
      redirectUri: 'https://broker.example/oauth/callback/google',
      state: 'st',
      codeChallenge: 'cc',
    }),
  );
  assert.equal(gEmail.hostname, 'accounts.google.com');
  assert.equal(gEmail.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(gEmail.searchParams.get('scope')?.includes('gmail.modify'));

  const gCal = new URL(
    buildAuthorizeUrl({
      provider: 'google',
      plugin: 'calendar',
      clientId: 'cid',
      redirectUri: 'https://broker.example/oauth/callback/google',
      state: 'st',
      codeChallenge: 'cc',
    }),
  );
  assert.ok(gCal.searchParams.get('scope')?.includes('auth/calendar'));

  const gDrive = new URL(
    buildAuthorizeUrl({
      provider: 'google',
      plugin: 'gdrive',
      clientId: 'cid',
      redirectUri: 'https://broker.example/oauth/callback/google',
      state: 'st',
      codeChallenge: 'cc',
    }),
  );
  assert.ok(gDrive.searchParams.get('scope')?.includes('drive.readonly'));

  for (const [provider, host] of [
    ['microsoft', 'login.microsoftonline.com'],
    ['github', 'github.com'],
    ['discord', 'discord.com'],
    ['notion', 'api.notion.com'],
    ['slack', 'slack.com'],
    ['todoist', 'todoist.com'],
  ]) {
    const u = new URL(
      buildAuthorizeUrl({
        provider,
        plugin: provider === 'microsoft' ? 'outlook' : provider,
        clientId: 'cid',
        redirectUri: `https://broker.example/oauth/callback/${provider}`,
        state: 'st',
        codeChallenge: 'cc',
      }),
    );
    assert.equal(u.hostname, host);
  }
});

test('start returns 503 Korean HTML when provider is unconfigured', async () => {
  const challenge = await sha256Base64Url(TEST_VERIFIER);
  const req = new Request(
    `https://broker.example/oauth/start?provider=google&plugin=email&port=48210&nonce=${TEST_NONCE}&code_challenge=${challenge}`,
  );
  const res = await handleRequest(req, { BROKER_HMAC_KEY: TEST_ENV.BROKER_HMAC_KEY });
  assert.equal(res.status, 503);
  const html = await res.text();
  assert.ok(html.includes('Google'));
});

test('full start -> callback -> exchange flow enforces PKCE and returns account info', async () => {
  const challenge = await sha256Base64Url(TEST_VERIFIER);
  const startRes = await handleRequest(
    new Request(
      `https://broker.example/oauth/start?provider=google&plugin=email&port=48210&nonce=${TEST_NONCE}&code_challenge=${challenge}`,
    ),
    TEST_ENV,
  );
  assert.equal(startRes.status, 302);
  const authLoc = new URL(startRes.headers.get('location') ?? '');
  const state = authLoc.searchParams.get('state') ?? '';
  assert.ok(state.length > 20);

  const cbRes = await handleRequest(
    new Request(
      `https://broker.example/oauth/callback/google?code=mock_code_123&state=${encodeURIComponent(state)}`,
    ),
    TEST_ENV,
  );
  assert.equal(cbRes.status, 302);
  const loopback = new URL(cbRes.headers.get('location') ?? '');
  assert.equal(loopback.origin, 'http://127.0.0.1:48210');
  assert.equal(loopback.searchParams.get('nonce'), TEST_NONCE);
  const ticket = loopback.searchParams.get('ticket') ?? '';
  assert.ok(ticket.length > 20);

  // Wrong verifier must fail with 401
  const badEx = await handleRequest(
    new Request('https://broker.example/oauth/exchange', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ticket,
        code_verifier: 'WRONG_VERIFIER_STRING_THAT_IS_LONG_ENOUGH_1234567',
      }),
    }),
    TEST_ENV,
  );
  assert.equal(badEx.status, 401);

  // Valid verifier exchanges code with mocked provider endpoints
  const mockFetch = async (input) => {
    const u = String(input);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(
        JSON.stringify({
          access_token: 'g_access_tok',
          refresh_token: 'g_refresh_tok',
          expires_in: 3600,
          scope: 'openid email',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (u.includes('googleapis.com/oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({
          sub: '1092837465',
          email: 'user@gmail.com',
          name: 'Pokat Tester',
          picture: 'https://lh3.googleusercontent.com/avatar',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };

  const goodEx = await handleRequest(
    new Request('https://broker.example/oauth/exchange', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket, code_verifier: TEST_VERIFIER }),
    }),
    TEST_ENV,
    mockFetch,
  );
  assert.equal(goodEx.status, 200);
  const exJson = await goodEx.json();
  assert.equal(exJson.ok, true);
  assert.equal(exJson.accessToken, 'g_access_tok');
  assert.equal(exJson.refreshToken, 'g_refresh_tok');
  assert.equal(exJson.account.email, 'user@gmail.com');
  assert.equal(exJson.account.displayName, 'Pokat Tester');
});

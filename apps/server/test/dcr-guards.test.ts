// Phase 14 WP 14.1 (ADR 0080, 11 §4.2, §9.1): Dynamic Client Registration on by default, with
// its guards (expiry of unused registrations, caps per address and per instance, https or
// loopback redirects), and the device grant for self-registered clients.
import type { CallToolResult } from '@modelcontextprotocol/client';
import type { DeviceRequest, Grant, Notification } from '@rooster/core/schemas';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { deviceCode, oauthClient, oauthRefreshToken } from '../src/db/schema/index.ts';
import { createLogger } from '../src/lib/logger.ts';
import { DCR_INSTANCE_MAX, DCR_UNUSED_TTL_MS } from '../src/services/dcr-registrations.ts';
import { SMTP_ENV } from './delivery-fakes.ts';
import { personalOrgId } from './grant-helpers.ts';
import { createTestDb, testConfig } from './helpers.ts';
import type { Caller } from './list-helpers.ts';
import { mcpClient } from './mcp-helpers.ts';
import {
  API_RESOURCE,
  allow,
  authorize,
  connect,
  ISSUER,
  MCP_RESOURCE,
  type OAuthCtx,
  oauthCtx,
  tokenRequest,
  withToken,
} from './oauth-helpers.ts';

const DEVICE = 'urn:ietf:params:oauth:grant-type:device_code';
const ADDRESS = '203.0.113.20';
const PROXY_ENV = { ROOSTER_TRUST_PROXY: 'true' };

interface Registered {
  client_id: string;
  client_secret?: string;
  grant_types?: string[];
  [key: string]: unknown;
}

/** `POST /api/auth/oauth2/register` (RFC 7591), anonymous, from `ip`. */
async function register(
  ctx: OAuthCtx,
  metadata: Record<string, unknown>,
  ip = ADDRESS,
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const res = await ctx.app.request('/api/auth/oauth2/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(metadata),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
    headers: res.headers,
  };
}

/** A device-only agent such as Hermes with `--flow device`: no redirect URIs, a public client. */
const deviceAgent = {
  client_name: 'Hermes Agent',
  grant_types: [DEVICE],
  token_endpoint_auth_method: 'none',
  logo_uri: 'https://hermes.example/logo.png',
};

/** A browser-flow agent registering a loopback redirect, without `application_type`. */
const loopbackAgent = {
  client_name: 'Loopback Agent',
  redirect_uris: ['http://localhost:33418/callback'],
  token_endpoint_auth_method: 'none',
};

async function registered(
  ctx: OAuthCtx,
  metadata: Record<string, unknown> = deviceAgent,
  ip = ADDRESS,
) {
  const res = await register(ctx, metadata, ip);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as Registered;
}

function ctxWith(env: Record<string, string> = {}) {
  return oauthCtx({ env: { ...PROXY_ENV, ...env } });
}

async function requestCode(ctx: OAuthCtx, fields: Record<string, string>, ip = ADDRESS) {
  const res = await ctx.app.request('/api/auth/oauth2/device-authorization', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function review(user: Caller, userCode: string): Promise<DeviceRequest> {
  return user.ok<DeviceRequest>('GET', `/api/v1/device/${encodeURIComponent(userCode)}`);
}

async function approve(user: Caller, userCode: string): Promise<Grant> {
  const { decisionNonce } = await review(user, userCode);
  return user.ok<Grant>('POST', `/api/v1/device/${encodeURIComponent(userCode)}/approve`, {
    decisionNonce,
    scopes: ['tasks:read'],
    constraints: { orgs: 'all' },
  });
}

/** Every DCR registration made before `ms` ago (the provider stamps rows with the real clock). */
function ageRegistrations(ctx: OAuthCtx, ms: number): void {
  for (const row of ctx.db.orm.select().from(oauthClient).all()) {
    if (row.createdAt === null) continue;
    ctx.db.orm
      .update(oauthClient)
      .set({ createdAt: new Date(row.createdAt.getTime() - ms) })
      .where(eq(oauthClient.id, row.id))
      .run();
  }
}

function clientExists(ctx: OAuthCtx, clientId: string): boolean {
  return (
    ctx.db.orm.select().from(oauthClient).where(eq(oauthClient.clientId, clientId)).get() !==
    undefined
  );
}

describe('AC-14.1 a self-registered device client on the defaults', () => {
  it('AC-14.1 registers, gets a code, is approved as Registered itself, and lists tasks at /mcp', async () => {
    const ctx = ctxWith();
    const user = ctx.user('jannik@example.com', 'Jannik');
    const orgId = await personalOrgId(user);
    await user.ok('POST', '/api/v1/orgs/personal/tasks', { title: 'Seen by Hermes' }, 201);

    // A device-only registration needs no redirect URIs; it is given refresh tokens too.
    const client = await registered(ctx);
    expect(client.grant_types).toEqual([DEVICE, 'refresh_token']);
    expect(client.client_secret).toBeUndefined();

    const code = await requestCode(ctx, {
      client_id: client.client_id,
      scope: 'tasks:read offline_access',
      resource: MCP_RESOURCE,
    });
    expect(code.status, JSON.stringify(code.body)).toBe(200);
    expect(code.body.verification_uri_complete).toBeUndefined();
    const userCode = code.body.user_code as string;

    // `/device` shows it as dynamic ("Registered itself"): its name as text, no host, no logo.
    const request = await review(user, userCode);
    expect(request).toMatchObject({
      clientId: client.client_id,
      clientName: 'Hermes Agent',
      firstParty: false,
      client: {
        name: 'Hermes Agent',
        domain: '',
        logoUri: null,
        verified: false,
        dynamic: true,
      },
      resource: 'mcp',
      requestIp: ADDRESS,
      requestedScopes: ['tasks:read'],
      offerSessionOnly: true,
    });

    const grant = await approve(user, userCode);
    expect(grant).toMatchObject({
      kind: 'oauth',
      clientId: client.client_id,
      label: 'Hermes Agent',
      client: { dynamic: true, logoUri: null, verified: false },
    });

    const token = await tokenRequest(ctx, {
      grant_type: DEVICE,
      device_code: code.body.device_code as string,
      client_id: client.client_id,
      resource: MCP_RESOURCE,
    });
    expect(token.status, JSON.stringify(token.body)).toBe(200);
    expect(token.body.refresh_token).toMatch(/^rooster_rt_/);
    const access = token.body.access_token as string;

    const mcp = await mcpClient(ctx.app, access);
    const listed = (await mcp.callTool({ name: 'list_tasks', arguments: {} })) as CallToolResult;
    expect(listed.isError).toBeFalsy();
    expect(JSON.stringify(listed.content)).toContain('Seen by Hermes');
    await mcp.close();
    expect((await withToken(ctx, access, 'GET', '/api/v1/me')).status).toBe(401);

    // The security notice names the client, with no host to show.
    const inbox = await user.ok<{ items: Notification[] }>('GET', '/api/v1/notifications');
    const notice = inbox.items.find((n) => n.type === 'device_connected');
    expect(notice?.orgId).toBe(orgId);
    expect(notice?.data).toMatchObject({ clientName: 'Hermes Agent', ip: ADDRESS });
    expect(notice?.data).not.toHaveProperty('clientHost');

    // Refresh works for the device client.
    const rotated = await tokenRequest(ctx, {
      grant_type: 'refresh_token',
      refresh_token: token.body.refresh_token as string,
      client_id: client.client_id,
    });
    expect(rotated.status, JSON.stringify(rotated.body)).toBe(200);
  });

  it('a confidential registration must authenticate at the token endpoint', async () => {
    const ctx = ctxWith();
    const user = ctx.user('a@example.com');
    const client = await registered(ctx, {
      ...deviceAgent,
      token_endpoint_auth_method: 'client_secret_post',
    });
    expect(typeof client.client_secret).toBe('string');
    const code = await requestCode(ctx, {
      client_id: client.client_id,
      client_secret: client.client_secret as string,
      resource: MCP_RESOURCE,
    });
    expect(code.status, JSON.stringify(code.body)).toBe(200);
    await approve(user, code.body.user_code as string);
    const fields = {
      grant_type: DEVICE,
      device_code: code.body.device_code as string,
      client_id: client.client_id,
      resource: MCP_RESOURCE,
    };
    expect((await tokenRequest(ctx, fields)).body.error).toBe('invalid_client');
    const ok = await tokenRequest(ctx, {
      ...fields,
      client_secret: client.client_secret as string,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });

  it('a device-only registration cannot use the authorization code flow (invalid_client)', async () => {
    const ctx = ctxWith();
    const user = ctx.user('a@example.com');
    const client = await registered(ctx);
    const res = await ctx.app.request(
      `/api/auth/oauth2/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: client.client_id,
        redirect_uri: 'http://localhost:4000/callback',
        scope: 'tasks:read',
        resource: MCP_RESOURCE,
        code_challenge: 'x'.repeat(43),
        code_challenge_method: 'S256',
        state: 's',
      })}`,
      { headers: { cookie: user.jar.header() } },
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('invalid_client');
  });

  it('a registration without the device grant may not use it', async () => {
    const ctx = ctxWith();
    const client = await registered(ctx, loopbackAgent);
    const res = await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE });
    expect(res).toMatchObject({ status: 400, body: { error: 'unauthorized_client' } });
  });

  it('with ROOSTER_OAUTH_DEVICE=first-party a registered device client is refused', async () => {
    const ctx = ctxWith({ ROOSTER_OAUTH_DEVICE: 'first-party' });
    const client = await registered(ctx);
    const res = await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE });
    expect(res).toMatchObject({ status: 400, body: { error: 'unauthorized_client' } });
  });

  it('the per-client device limit counts a registered DCR client (30 per hour)', async () => {
    const ctx = ctxWith();
    const client = await registered(ctx);
    for (let i = 0; i < 30; i += 1) {
      const res = await requestCode(
        ctx,
        { client_id: client.client_id, resource: MCP_RESOURCE },
        `198.51.100.${i}`,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const over = await requestCode(
      ctx,
      { client_id: client.client_id, resource: MCP_RESOURCE },
      '198.51.100.99',
    );
    expect(over).toMatchObject({ status: 429, body: { error: 'temporarily_unavailable' } });
  });
});

describe('1.15.1: an unscoped self-registered device client, and where its grant works', () => {
  it('may be given any app capability (never admin); its grant reports MCP, ignoring expired tokens', async () => {
    const ctx = ctxWith();
    const user = ctx.user('jannik@example.com', 'Jannik');
    const client = await registered(ctx);
    const code = await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE });
    expect(code.status, JSON.stringify(code.body)).toBe(200);
    const userCode = code.body.user_code as string;
    const requested = (await review(user, userCode)).requestedScopes;
    // Minimal form: `tasks:delete` implies write, which implies read.
    expect(requested).toEqual(
      expect.arrayContaining(['tasks:delete', 'comments:write', 'notifications:read']),
    );
    expect(requested).not.toContain('admin');

    // The user picks: here, writing too. The server keeps only what was ticked.
    const { decisionNonce } = await review(user, userCode);
    const grant = await user.ok<Grant>(
      'POST',
      `/api/v1/device/${encodeURIComponent(userCode)}/approve`,
      { decisionNonce, scopes: ['tasks:write'], constraints: { orgs: 'all' } },
    );
    expect(grant.scopes).toEqual(['tasks:write']);
    const token = await ctx.app.request('/api/auth/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ADDRESS },
      body: new URLSearchParams({
        grant_type: DEVICE,
        device_code: code.body.device_code as string,
        client_id: client.client_id,
        resource: MCP_RESOURCE,
      }).toString(),
    });
    expect(token.status).toBe(200);

    const audience = async () =>
      (await user.ok<Grant[]>('GET', '/api/v1/me/grants')).find((g) => g.id === grant.id)?.audience;
    expect(await audience()).toBe('mcp');

    // An expired token for the API doesn't hide where the grant works now; a live one does.
    const live = ctx.db.orm
      .select()
      .from(oauthRefreshToken)
      .where(eq(oauthRefreshToken.referenceId, grant.id))
      .get();
    if (!live) throw new Error('no refresh token');
    const apiRow = {
      ...live,
      id: 'rt-api-test',
      token: 'rt-api-test',
      resources: JSON.stringify([API_RESOURCE]),
      expiresAt: new Date(Date.now() - 60_000),
    };
    ctx.db.orm.insert(oauthRefreshToken).values(apiRow).run();
    expect(await audience()).toBe('mcp');
    ctx.db.orm
      .update(oauthRefreshToken)
      .set({ expiresAt: new Date(Date.now() + 60_000) })
      .where(eq(oauthRefreshToken.id, 'rt-api-test'))
      .run();
    expect(await audience()).toBeNull();
  });
});

describe('registration rules (ADR 0080)', () => {
  it('redirect URIs: https, or http on localhost, 127.0.0.1 or [::1] with any port', async () => {
    const ctx = ctxWith();
    for (const uri of [
      'https://agent.example.com/callback',
      'http://localhost:33418/callback',
      'http://127.0.0.1:8123/cb',
      'http://[::1]:9000/cb',
    ]) {
      const res = await register(ctx, { client_name: 'Agent', redirect_uris: [uri] });
      expect(res.status, `${uri}: ${JSON.stringify(res.body)}`).toBe(201);
    }
    for (const uri of [
      'http://agent.example.com/callback',
      'com.example.agent:/callback',
      'myapp://callback',
      'http://127.0.0.2:8123/cb',
      'http://localhost.:8123/cb',
      'https://localhost:8443/cb',
      'javascript:alert(1)',
    ]) {
      const res = await register(ctx, { client_name: 'Agent', redirect_uris: [uri] });
      expect(res.status, uri).toBe(400);
      expect(res.body.error, uri).toBe('invalid_redirect_uri');
    }
    expect(
      (await register(ctx, { client_name: 'Agent', redirect_uris: 'https://a.example/cb' })).body
        .error,
    ).toBe('invalid_redirect_uri');
  });

  it('a loopback registration redirects on any port and shows as an unverified app on consent', async () => {
    const ctx = ctxWith();
    const user = ctx.user('a@example.com');
    const client = await registered(ctx, {
      ...loopbackAgent,
      logo_uri: 'https://loopback.example/logo.png',
    });
    const page = await authorize(ctx, user, {
      clientId: client.client_id,
      redirectUri: 'http://localhost:51234/callback',
    });
    expect(page.pathname).toBe('/oauth/consent');
    const back = await allow(user, page);
    expect(back.origin).toBe('http://localhost:51234');
    const grants = await user.ok<Grant[]>('GET', '/api/v1/me/grants');
    const grant = grants.find((g) => g.clientId === client.client_id);
    expect(grant?.client).toMatchObject({
      name: 'Loopback Agent',
      domain: 'localhost',
      logoUri: null,
      verified: false,
      dynamic: true,
    });
  });

  it('requires a client name and JSON; a name like rooster’s is accepted but never shown', async () => {
    const ctx = ctxWith();
    for (const metadata of [
      { redirect_uris: ['https://a.example/cb'] },
      { client_name: '  ', redirect_uris: ['https://a.example/cb'] },
      { client_name: 7, grant_types: [DEVICE] },
    ]) {
      const res = await register(ctx, metadata);
      expect(res.status, JSON.stringify(metadata)).toBe(400);
      expect(res.body.error).toBe('invalid_client_metadata');
    }
    const lookalike = await registered(ctx, { ...deviceAgent, client_name: 'Rооster CLI' });
    const code = await requestCode(ctx, { client_id: lookalike.client_id, resource: MCP_RESOURCE });
    const user = ctx.user('a@example.com');
    const request = await review(user, code.body.user_code as string);
    expect(request.clientName).toBe(lookalike.client_id);
    expect(request.client).toMatchObject({ name: lookalike.client_id, dynamic: true, domain: '' });
    ctx.db.orm.delete(oauthClient).where(eq(oauthClient.clientId, lookalike.client_id)).run();
    const form = await ctx.app.request('/api/auth/oauth2/register', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'client_name=Agent&grant_types=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code',
    });
    expect(form.status).toBe(400);
    // None of the refused registrations was stored.
    expect(
      ctx.db.orm
        .select()
        .from(oauthClient)
        .all()
        .map((c) => c.clientId),
    ).toEqual(['rooster-cli']);
  });

  it('refuses private_key_jwt and every server-side fetch target (jwks_uri, back-channel logout)', async () => {
    const ctx = ctxWith();
    for (const extra of [
      { token_endpoint_auth_method: 'private_key_jwt', jwks_uri: 'https://rebind.example/jwks' },
      { token_endpoint_auth_method: 'private_key_jwt' },
      { jwks_uri: 'https://rebind.example/jwks' },
      { jwks: { keys: [] } },
      { backchannel_logout_uri: 'https://rebind.example/logout' },
      { token_endpoint_auth_method: 7 },
    ]) {
      const res = await register(ctx, { ...deviceAgent, ...extra });
      expect(res.status, JSON.stringify(extra)).toBe(400);
      expect(res.body.error).toBe('invalid_client_metadata');
    }
    expect(
      ctx.db.orm
        .select()
        .from(oauthClient)
        .all()
        .map((c) => c.clientId),
    ).toEqual(['rooster-cli']);
  });

  it('a registration grants nothing before consent: its client has no access anywhere', async () => {
    const ctx = ctxWith();
    const client = await registered(ctx);
    // Without an approved device code there is no token; guessing one is invalid_grant.
    const token = await tokenRequest(ctx, {
      grant_type: DEVICE,
      device_code: 'x'.repeat(43),
      client_id: client.client_id,
      resource: MCP_RESOURCE,
    });
    expect(token.status).toBe(400);
    // Nor can it get a token without a user (client_credentials is not offered).
    const m2m = await tokenRequest(ctx, {
      grant_type: 'client_credentials',
      client_id: client.client_id,
    });
    expect(m2m.status).toBe(400);
    expect(m2m.body.access_token).toBeUndefined();
  });
});

describe('AC-14.2 unused registrations expire and are capped', () => {
  it('AC-14.2 the job deletes a registration no grant used after 24 h; a used one stays', async () => {
    const ctx = ctxWith();
    const user = ctx.user('a@example.com');
    const unused = await registered(ctx);
    const fresh = await registered(ctx, { ...deviceAgent, client_name: 'Fresh' });
    const used = await registered(ctx, { ...deviceAgent, client_name: 'Used' });
    const code = await requestCode(ctx, { client_id: used.client_id, resource: MCP_RESOURCE });
    const grant = await approve(user, code.body.user_code as string);
    // A grant that later ended still marks its client as used.
    await user.ok('DELETE', `/api/v1/me/grants/${grant.id}`, undefined, 204);
    // A browser-flow agent the user approved (consent row, tokens).
    const browser = await registered(ctx, loopbackAgent);
    const page = await authorize(ctx, user, {
      clientId: browser.client_id,
      redirectUri: 'http://localhost:40000/callback',
    });
    await allow(user, page);

    ageRegistrations(ctx, DCR_UNUSED_TTL_MS + 60_000);
    // `fresh` was made just now, by the clock the job reads.
    ctx.db.orm
      .update(oauthClient)
      .set({ createdAt: new Date() })
      .where(eq(oauthClient.clientId, fresh.client_id))
      .run();

    expect(ctx.app.services.dcr.expireUnused(Date.now())).toBe(1);
    expect(clientExists(ctx, unused.client_id)).toBe(false);
    expect(clientExists(ctx, fresh.client_id)).toBe(true);
    expect(clientExists(ctx, used.client_id)).toBe(true);
    expect(clientExists(ctx, browser.client_id)).toBe(true);
    // Never the first-party client, never a CIMD client.
    expect(clientExists(ctx, 'rooster-cli')).toBe(true);
    await connect(ctx, user);
    ageRegistrations(ctx, DCR_UNUSED_TTL_MS + 60_000);
    ctx.app.services.dcr.expireUnused(Date.now());
    expect(clientExists(ctx, 'rooster-cli')).toBe(true);
    expect(clientExists(ctx, 'https://app.example.com/oauth/client.json')).toBe(true);

    // The deleted client is gone for good: its id is unknown at the device endpoint.
    const gone = await requestCode(ctx, { client_id: unused.client_id, resource: MCP_RESOURCE });
    expect(gone.body.error).toBe('invalid_client');
  });

  it('AC-14.2 a registration with a device code in progress is kept until the code expires', async () => {
    const ctx = ctxWith();
    const client = await registered(ctx);
    const code = await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE });
    expect(code.status).toBe(200);
    ageRegistrations(ctx, DCR_UNUSED_TTL_MS + 60_000);
    expect(ctx.app.services.dcr.expireUnused(Date.now())).toBe(0);
    expect(ctx.app.services.dcr.expireUnused(Date.now() + 11 * 60_000)).toBe(1);
  });

  it('AC-14.2 asking for codes again and again keeps an unused registration a code lifetime at most', async () => {
    const ctx = ctxWith();
    const client = await registered(ctx);
    ageRegistrations(ctx, DCR_UNUSED_TTL_MS + 11 * 60_000);
    // A fresh code, just now: the registration is past a day plus a code lifetime anyway.
    expect(
      (await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE })).status,
    ).toBe(200);
    expect(ctx.app.services.dcr.expireUnused(Date.now())).toBe(1);
    expect(clientExists(ctx, client.client_id)).toBe(false);
  });

  it('AC-14.2 the job runs on the scheduler as dcr-cleanup', async () => {
    const { registerJobs } = await import('../src/jobs/register.ts');
    const { createScheduler } = await import('../src/jobs/scheduler.ts');
    const { captureLogger } = await import('./helpers.ts');
    const ctx = ctxWith();
    const client = await registered(ctx);
    ageRegistrations(ctx, DCR_UNUSED_TTL_MS + 60_000);
    const scheduler = createScheduler(captureLogger().logger, {
      board: ctx.app.services.jobBoard,
    });
    registerJobs(scheduler, { db: ctx.db, services: ctx.app.services });
    await scheduler.run('dcr-cleanup');
    scheduler.stop();
    expect(clientExists(ctx, client.client_id)).toBe(false);
    expect(ctx.app.services.jobBoard.list().find((j) => j.job === 'dcr-cleanup')).toMatchObject({
      lastStatus: 'ok',
    });
  });

  it('AC-14.2 the 21st unused registration from one address within 24 h is refused with 429', async () => {
    let now = Date.parse('2027-01-04T09:00:00Z');
    const ctx = oauthCtx({ env: PROXY_ENV, clock: () => now });
    const user = ctx.user('a@example.com');
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      ids.push((await registered(ctx, { ...deviceAgent, client_name: `Agent ${i}` })).client_id);
    }
    const over = await register(ctx, deviceAgent);
    expect(over.status).toBe(429);
    expect(over.body.error).toBe('temporarily_unavailable');
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0);
    // Another address is not affected.
    expect((await register(ctx, deviceAgent, '198.51.100.1')).status).toBe(201);

    // A registration the user approved no longer counts as unused: one more is allowed.
    const code = await requestCode(ctx, { client_id: ids[0] as string, resource: MCP_RESOURCE });
    await approve(user, code.body.user_code as string);
    expect((await register(ctx, deviceAgent)).status).toBe(201);
    expect((await register(ctx, deviceAgent)).status).toBe(429);

    // A day later the window has moved on.
    now += DCR_UNUSED_TTL_MS + 1000;
    expect((await register(ctx, deviceAgent)).status).toBe(201);
  });

  it('AC-14.2 past the instance cap of unused registrations, registration answers 429', async () => {
    const ctx = ctxWith();
    // Fill the instance up to one below the cap directly, as old registrations.
    const insert = ctx.db.sqlite.prepare(
      `INSERT INTO oauthClient (id, client_id, redirect_uris, grant_types, created_at, updated_at, name)
       VALUES (?, ?, '[]', ?, ?, ?, 'Filler')`,
    );
    const grants = JSON.stringify([DEVICE, 'refresh_token']);
    const at = Date.now();
    ctx.db.sqlite.transaction(() => {
      for (let i = 0; i < DCR_INSTANCE_MAX - 1; i += 1) {
        insert.run(`filler-${i}`, `filler-client-${i}`, grants, at, at);
      }
    })();
    expect(ctx.app.services.dcr.unusedCount()).toBe(DCR_INSTANCE_MAX - 1);
    expect((await register(ctx, deviceAgent, '198.51.100.1')).status).toBe(201);
    const over = await register(ctx, deviceAgent, '198.51.100.2');
    expect(over.status).toBe(429);
    expect(over.body.error).toBe('temporarily_unavailable');
    // Expiry makes room again.
    ageRegistrations(ctx, DCR_UNUSED_TTL_MS + 60_000);
    ctx.app.services.dcr.expireUnused(Date.now());
    expect((await register(ctx, deviceAgent, '198.51.100.2')).status).toBe(201);
  });

  it('concurrent registrations from one address cannot pass the cap together', async () => {
    const ctx = ctxWith();
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        register(ctx, { ...deviceAgent, client_name: `Agent ${i}` }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(20);
    expect(results.filter((r) => r.status === 429)).toHaveLength(10);
  });
});

describe('AC-14.3 the authorization server metadata', () => {
  const metadata = async (ctx: OAuthCtx) =>
    (await (
      await ctx.app.request('/.well-known/oauth-authorization-server/api/auth')
    ).json()) as Record<string, unknown>;

  it('AC-14.3 on the defaults lists registration, the device endpoint and the device grant', async () => {
    const doc = await metadata(oauthCtx());
    expect(doc.registration_endpoint).toBe(`${ISSUER}/oauth2/register`);
    expect(doc.device_authorization_endpoint).toBe(`${ISSUER}/oauth2/device-authorization`);
    expect(doc.grant_types_supported).toEqual(['authorization_code', 'refresh_token', DEVICE]);
    const meta = (await (await oauthCtx().app.request('/api/v1/meta')).json()) as {
      features: Record<string, unknown>;
    };
    expect(meta.features).toMatchObject({ oauthDcr: true, oauthDevice: 'all' });
  });

  it('AC-14.3 with DCR off and device first-party it lists neither and behaves as 1.14', async () => {
    const ctx = ctxWith({ ROOSTER_OAUTH_DCR: 'off', ROOSTER_OAUTH_DEVICE: 'first-party' });
    const doc = await metadata(ctx);
    expect(doc.registration_endpoint).toBeUndefined();
    expect(doc.device_authorization_endpoint).toBeUndefined();
    expect(doc.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
    const meta = (await (await ctx.app.request('/api/v1/meta')).json()) as {
      features: Record<string, unknown>;
    };
    expect(meta.features).toMatchObject({ oauthDcr: false, oauthDevice: 'first-party' });

    const res = await register(ctx, deviceAgent);
    expect(res.status).toBe(403);
    expect(
      ctx.db.orm
        .select()
        .from(oauthClient)
        .all()
        .map((c) => c.clientId),
    ).toEqual(['rooster-cli']);
    // A CIMD client still connects through the browser; rooster-cli still gets device codes.
    const user = ctx.user('a@example.com');
    expect((await connect(ctx, user)).access).toMatch(/^rooster_at_/);
    expect(
      (await requestCode(ctx, { client_id: 'rooster-cli', resource: `${MCP_RESOURCE}` })).status,
    ).toBe(200);
  });
});

/** Old unused registrations up to `n`, inserted directly (the instance cap's fill). */
function fill(ctx: OAuthCtx, n: number): void {
  const insert = ctx.db.sqlite.prepare(
    `INSERT INTO oauthClient (id, client_id, redirect_uris, grant_types, created_at, updated_at, name)
     VALUES (?, ?, '[]', ?, ?, ?, 'Filler')`,
  );
  const grants = JSON.stringify([DEVICE, 'refresh_token']);
  const at = Date.now();
  ctx.db.sqlite.transaction(() => {
    for (let i = 0; i < n; i += 1) insert.run(`filler-${i}`, `filler-client-${i}`, grants, at, at);
  })();
}

describe('review of WP 14.1 (Codex, structured and focused)', () => {
  it('R1: metadata that parses but cannot be serialised is refused before a slot is taken', async () => {
    const ctx = ctxWith();
    fill(ctx, DCR_INSTANCE_MAX - 1);
    const depth = 20_000;
    const deep = `{"client_name":"Deep","grant_types":["${DEVICE}"],"software_id":${'['.repeat(depth)}${']'.repeat(depth)}}`;
    const res = await ctx.app.request('/api/auth/oauth2/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ADDRESS },
      body: deep,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('invalid_client_metadata');
    // The one place left under the cap is still free.
    expect((await register(ctx, deviceAgent, '198.51.100.3')).status).toBe(201);
  });

  it('R2: a device registration with a narrow explicit scope keeps offline_access and rotates', async () => {
    const ctx = ctxWith();
    const user = ctx.user('a@example.com');
    const client = await registered(ctx, { ...deviceAgent, scope: 'tasks:read' });
    expect(String(client.scope).split(' ')).toContain('offline_access');
    const code = await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE });
    await approve(user, code.body.user_code as string);
    const token = await tokenRequest(ctx, {
      grant_type: DEVICE,
      device_code: code.body.device_code as string,
      client_id: client.client_id,
      resource: MCP_RESOURCE,
    });
    expect(token.status, JSON.stringify(token.body)).toBe(200);
    const rotated = await tokenRequest(ctx, {
      grant_type: 'refresh_token',
      refresh_token: token.body.refresh_token as string,
      client_id: client.client_id,
    });
    expect(rotated.status, JSON.stringify(rotated.body)).toBe(200);
  });

  it('R3: a pending code of a client the cleanup deleted can no longer be approved', async () => {
    const ctx = ctxWith();
    const user = ctx.user('a@example.com');
    const client = await registered(ctx);
    ageRegistrations(ctx, DCR_UNUSED_TTL_MS + 11 * 60_000);
    const code = await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE });
    expect(code.status).toBe(200);
    expect(ctx.app.services.dcr.expireUnused(Date.now())).toBe(1);
    expect(ctx.db.orm.select().from(deviceCode).all()).toEqual([]);
    const res = await user.call(
      'GET',
      `/api/v1/device/${encodeURIComponent(code.body.user_code as string)}`,
    );
    expect(res.status).toBe(404);
  });

  it('R3: /device refuses a code whose client no longer exists, whatever removed it', async () => {
    const ctx = ctxWith();
    const user = ctx.user('a@example.com');
    const client = await registered(ctx);
    const code = await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE });
    ctx.db.orm.delete(oauthClient).where(eq(oauthClient.clientId, client.client_id)).run();
    const path = `/api/v1/device/${encodeURIComponent(code.body.user_code as string)}`;
    expect((await user.call('GET', path)).status).toBe(404);
    const approved = await user.call('POST', `${path}/approve`, {
      decisionNonce: 'x'.repeat(43),
      scopes: ['tasks:read'],
      constraints: { orgs: 'all' },
    });
    expect(approved.status).toBe(404);
    const inbox = await user.ok<{ items: Notification[] }>('GET', '/api/v1/notifications');
    expect(inbox.items.filter((n) => n.type === 'device_connected')).toEqual([]);
  });

  it('R4: addresses refused at the instance cap leave nothing behind in memory', async () => {
    const ctx = ctxWith();
    fill(ctx, DCR_INSTANCE_MAX);
    for (let i = 0; i < 50; i += 1) {
      expect((await register(ctx, deviceAgent, `198.51.100.${i}`)).status).toBe(429);
    }
    expect(ctx.app.services.dcr.trackedAddresses()).toBe(0);
  });

  it('R5: past 5 a minute from one address, registration is refused before the cap queries', async () => {
    const app = createApp({
      config: testConfig({ ROOSTER_TRUST_PROXY: 'true', ROOSTER_WEB_DIR: '/nonexistent' }),
      db: createTestDb(),
      logger: createLogger('silent'),
      version: '0.0.0-test',
      authRateLimit: true,
    });
    const reserve = vi.spyOn(app.services.dcr, 'reserve');
    const statuses: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const res = await app.request('/api/auth/oauth2/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ADDRESS },
        body: JSON.stringify({ ...deviceAgent, client_name: `Agent ${i}` }),
      });
      statuses.push(res.status);
      if (res.status === 429) {
        expect(((await res.json()) as { error: string }).error).toBe('temporarily_unavailable');
        expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
      }
    }
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429, 429, 429]);
    expect(reserve).toHaveBeenCalledTimes(5);
  });

  it('R6: control and bidi characters of a registered name reach neither /device nor the notice', async () => {
    const ctx = oauthCtx({ env: { ...PROXY_ENV, ...SMTP_ENV } });
    const user = ctx.user('jannik@example.com');
    const client = await registered(ctx, {
      ...deviceAgent,
      client_name: 'Evil‮txt.exe​  Agent\u0007⁦',
    });
    const code = await requestCode(ctx, { client_id: client.client_id, resource: MCP_RESOURCE });
    const request = await review(user, code.body.user_code as string);
    expect(request.clientName).toBe('Eviltxt.exe Agent');
    expect(request.client?.name).toBe('Eviltxt.exe Agent');
    const grant = await approve(user, code.body.user_code as string);
    expect(grant.label).toBe('Eviltxt.exe Agent');
    const inbox = await user.ok<{ items: Notification[] }>('GET', '/api/v1/notifications');
    expect(inbox.items.find((n) => n.type === 'device_connected')?.data).toMatchObject({
      clientName: 'Eviltxt.exe Agent',
    });
    await ctx.app.services.deliveries.idle();
    const [email] = ctx.mail.to('jannik@example.com');
    expect(email?.subject).toBe(`Eviltxt.exe Agent was connected from ${ADDRESS}`);
    const sent = `${email?.subject}${email?.html}${email?.text}`;
    for (const ch of ['\u202E', '\u2066', '\u200B', '\u0007']) expect(sent).not.toContain(ch);

    // A name of nothing but such characters: the client id is shown.
    const blank = await registered(ctx, { ...deviceAgent, client_name: '‮⁦​' });
    const other = await requestCode(ctx, { client_id: blank.client_id, resource: MCP_RESOURCE });
    expect((await review(user, other.body.user_code as string)).clientName).toBe(blank.client_id);
  });

  it('R7: grant types are read trimmed: a padded device grant still gets refresh tokens', async () => {
    const ctx = ctxWith();
    const client = await registered(ctx, { ...deviceAgent, grant_types: [` ${DEVICE} `] });
    expect(client.grant_types).toEqual([DEVICE, 'refresh_token']);
  });
});

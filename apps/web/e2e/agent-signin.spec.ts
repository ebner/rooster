import { expectAxeClean } from './support/a11y';
import { apiCall, signInAs, uniqueEmail } from './support/auth';
import { e2eEnv } from './support/env';
import { expect, test } from './support/test';

/**
 * Phase 14 (ADR 0080), AC-14.1: an agent signs in without a token. A third-party client that
 * registers itself (Dynamic Client Registration) for the device grant gets a code; the user
 * types it at `/device`, sees the client as "Unverified · Registered itself" with its name and
 * no logo, and allows; the client's poll gets tokens bound to `/mcp`, and it lists tasks there.
 */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-init')) {
      sessionStorage.setItem('e2e-init', '1');
      localStorage.setItem('rooster.locale', 'en');
    }
  });
});

const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
/** The agent's own address (each spec sends its own, so per-IP limits are not shared). */
const agentIp = '203.0.113.141';
const api = `http://localhost:${e2eEnv.apiPort}`;

test('AC-14.1 a self-registered device client is approved on /device and lists tasks over /mcp', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const headers = { 'X-Forwarded-For': agentIp };

  // The agent discovers the resource and the authorization server from /mcp's metadata.
  const resourceDoc = (await (
    await request.get(`${api}/.well-known/oauth-protected-resource/mcp`)
  ).json()) as { resource: string; authorization_servers: string[] };
  const resource = resourceDoc.resource;
  const issuer = resourceDoc.authorization_servers[0] as string;
  const asPath = `/.well-known/oauth-authorization-server${new URL(issuer).pathname}`;
  const as = (await (await request.get(`${api}${asPath}`)).json()) as {
    registration_endpoint?: string;
    device_authorization_endpoint?: string;
    grant_types_supported: string[];
  };
  expect(as.registration_endpoint).toBeTruthy();
  expect(as.device_authorization_endpoint).toBeTruthy();
  expect(as.grant_types_supported).toContain(DEVICE_GRANT);

  // It registers itself for the device grant: no redirect URIs, a public client.
  const registration = await request.post('/api/auth/oauth2/register', {
    headers,
    data: {
      client_name: 'Hermes Agent',
      grant_types: [DEVICE_GRANT],
      token_endpoint_auth_method: 'none',
      logo_uri: 'https://hermes.example/logo.png',
    },
  });
  expect(registration.status(), await registration.text()).toBe(201);
  const client = (await registration.json()) as { client_id: string };

  const started = await request.post('/api/auth/oauth2/device-authorization', {
    headers,
    form: { client_id: client.client_id, scope: 'tasks:read', resource },
  });
  expect(started.status(), await started.text()).toBe(200);
  const flow = (await started.json()) as {
    device_code: string;
    user_code: string;
    verification_uri: string;
    verification_uri_complete?: string;
    interval: number;
  };
  expect(flow.verification_uri_complete).toBeUndefined();
  expect(new URL(flow.verification_uri).pathname).toBe('/device');

  // The user has a task the agent will list.
  const email = uniqueEmail('agent.signin');
  await signInAs(page, email, undefined, { startAt: '/device', landing: /\/device$/ });
  const created = await apiCall(page, 'POST', '/api/v1/orgs/personal/tasks', {
    title: 'Water the tomatoes',
  });
  expect(created.status(), await created.text()).toBe(201);

  // The code is typed, never taken from a link.
  await page.getByRole('textbox', { name: 'Code' }).fill(flow.user_code.toLowerCase());
  await page.getByRole('button', { name: 'Continue' }).click();

  const form = page.getByTestId('device-request');
  await expect(form).toBeVisible();
  await expect(page.getByTestId('device-client-name')).toHaveText('Hermes Agent');
  await expect(page.getByTestId('device-unverified')).toBeVisible();
  await expect(page.getByTestId('device-registered-itself')).toHaveText('Registered itself');
  await expect(form.locator('img')).toHaveCount(0);
  await expect(page.getByTestId('device-origin')).toContainText(agentIp);
  await expect(page.getByTestId('device-account')).toHaveText(email);
  await expectAxeClean(page, 'device approval (self-registered client)');

  await page.getByTestId('device-approve').click();
  await expect(page.getByTestId('device-done')).toContainText('Hermes Agent');

  // The approval came before the first poll, so the first poll is not too fast.
  const token = await request.post('/api/auth/oauth2/token', {
    headers,
    form: {
      grant_type: DEVICE_GRANT,
      device_code: flow.device_code,
      client_id: client.client_id,
      resource,
    },
  });
  expect(token.status(), await token.text()).toBe(200);
  const tokens = (await token.json()) as { access_token: string; refresh_token?: string };
  expect(tokens.refresh_token).toBeTruthy();

  // The token works at /mcp only.
  const bearer = { Authorization: `Bearer ${tokens.access_token}` };
  expect((await request.get('/api/v1/me', { headers: bearer })).status()).toBe(401);
  const rpc = await request.post(`${api}/mcp`, {
    headers: {
      ...bearer,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    data: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_tasks', arguments: {} },
    },
  });
  const text = await rpc.text();
  expect(rpc.status(), text).toBe(200);
  expect(text).not.toContain('"isError":true');
  expect(text).toContain('Water the tomatoes');
});

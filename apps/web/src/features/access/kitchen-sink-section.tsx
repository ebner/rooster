import { isLocale } from '@rooster/i18n/core';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DisplayPrefs } from '../../lib/format';
import { Group, Section } from '../dev-ui/layout';
import { LinkedIdentitiesSection } from '../settings/linked-identities';
import { AgentsPage } from './agents-page';
import { ConnectedAppsSection, NewTokenForm } from './connected-apps';
import { ConsentPage, type ConsentPageState } from './consent-page';
import { ConstraintEditor } from './constraint-editor';
import { DevicePage, type DevicePageState } from './device-page';
import {
  cliDeviceRequestFields,
  fixtureConsentRequests,
  fixtureDeviceRequests,
  fixtureGrantOrgs,
  fixtureGrants,
  fixtureGroupIds,
  fixtureIdentities,
  fixtureRemovedIdentities,
  fixtureUserCode,
} from './fixtures';
import {
  ceilingForGrant,
  defaultTokenValue,
  deviceStart,
  type GrantValue,
  valueFromGrant,
} from './grant-model';

const noop = async () => undefined;

/**
 * Kitchen-sink entries for agent access (P8 WP 8.2, P9 WP 9.3/9.6): the editor, `/device`,
 * the OAuth consent screen, Connected apps and the linked sign-in identities.
 */
export function AccessKitchenSection() {
  const { t, i18n } = useTranslation('settings');
  const locale = isLocale(i18n.language) ? i18n.language : 'en';
  const prefs: DisplayPrefs = {
    locale,
    timezone: 'Europe/Stockholm',
    dateFormat: locale === 'sv' ? 'd MMM' : 'MMM d',
    timeFormat: locale === 'sv' ? '24h' : '12h',
  };
  const now = useMemo(() => Date.now(), []);
  const grants = useMemo(() => fixtureGrants(now), [now]);
  const oauth = grants.find((g) => g.kind === 'oauth');
  const orgs = fixtureGrantOrgs;

  const [free, setFree] = useState<GrantValue>(() => ({
    ...defaultTokenValue(orgs),
    scopes: ['tasks:write'],
    constraints: {
      orgs: [
        { orgId: orgs[0]?.id ?? '', read: 'all', write: 'none' },
        { orgId: orgs[1]?.id ?? '', read: 'all', write: { groups: [fixtureGroupIds.companyPrio] } },
      ],
    },
  }));
  const [narrow, setNarrow] = useState<GrantValue>(() =>
    oauth ? valueFromGrant(oauth) : defaultTokenValue(orgs),
  );
  const [phone, setPhone] = useState<GrantValue>(() => defaultTokenValue(orgs));

  const request = {
    ...cliDeviceRequestFields,
    userCode: fixtureUserCode,
    clientId: 'rooster-cli',
    clientName: 'rooster CLI',
    requestedScopes: [
      'tasks:delete',
      'comments:write',
      'groups:write',
      'tasks:assign',
      'notifications:read',
    ] as const,
    expiresAt: now + 10 * 60 * 1000,
    decisionNonce: 'fixture-device-nonce',
  };
  const devices = useMemo(() => fixtureDeviceRequests(now), [now]);
  const deviceStates: [string, DevicePageState, GrantValue?][] = [
    [t('access.dev.deviceEnter'), { kind: 'enter' }],
    [t('access.dev.deviceLinkCode'), { kind: 'enter', codeInLink: true }],
    [t('access.dev.deviceExpired'), { kind: 'enter', code: fixtureUserCode, error: 'expired' }],
    [t('access.dev.deviceTooMany'), { kind: 'enter', code: fixtureUserCode, error: 'tooMany' }],
    [
      t('access.dev.deviceRequest'),
      { kind: 'request', request: { ...request, requestedScopes: [...request.requestedScopes] } },
    ],
    [t('access.dev.deviceCli'), { kind: 'request', request: devices.cli }],
    [t('access.dev.deviceApp'), { kind: 'request', request: devices.app }],
    [t('access.dev.deviceStepUp'), { kind: 'request', request: devices.stepUp }],
    [t('access.dev.deviceDynamic'), { kind: 'request', request: devices.dynamic }],
    [
      t('access.dev.deviceSessionOnly'),
      { kind: 'request', request: devices.app },
      { ...deviceStart(devices.app, orgs).value, expiry: 'session' },
    ],
    [t('access.dev.deviceApproved'), { kind: 'approved', clientName: request.clientName }],
    [
      t('access.dev.deviceDenied'),
      { kind: 'denied', clientName: devices.app.clientName, app: true },
    ],
  ];
  const created = grants[1];
  const mcpToken = grants.find((grant) => grant.audience === 'mcp');
  const consent = useMemo(() => fixtureConsentRequests(now), [now]);
  const consentStates: [string, ConsentPageState][] = [
    [t('access.dev.consentVerified'), { kind: 'request', request: consent.verified }],
    [t('access.dev.consentDynamic'), { kind: 'request', request: consent.dynamic }],
    [t('access.dev.consentDynamicLogo'), { kind: 'request', request: consent.dynamicLogo }],
    [t('access.dev.consentLoopback'), { kind: 'request', request: consent.loopback }],
    [t('access.dev.consentStepUp'), { kind: 'request', request: consent.stepUp }],
    [t('access.dev.consentStepUpDeleting'), { kind: 'request', request: consent.stepUpDeleting }],
    [t('access.dev.consentInvalid'), { kind: 'invalid' }],
    [t('access.dev.consentFailed'), { kind: 'failed' }],
    [t('access.dev.consentLoading'), { kind: 'loading' }],
    [
      t('access.dev.consentLeaving'),
      { kind: 'leaving', accepted: true, clientName: consent.verified.client.name },
    ],
  ];
  const identities = useMemo(() => fixtureIdentities(now), [now]);
  const removedIdentities = useMemo(() => fixtureRemovedIdentities(now), [now]);
  const allowed = async () => true;
  const unlinked = async () => 'unlinked' as const;

  const createToken = async () => {
    throw new Error('kitchen sink');
  };
  const origin = 'https://rooster.example.com';

  return (
    <Section id="access" title={t('access.dev.section')}>
      <Group title={t('access.dev.agents')} className="grid gap-6 wide:grid-cols-2">
        <figure className="flex max-w-pane-max flex-col gap-2" data-testid="agents-specimen">
          <AgentsPage
            origin={origin}
            deviceGrant="all"
            orgs={orgs}
            prefs={prefs}
            now={now}
            onCreateToken={createToken}
            initialOpen={{ clients: ['hermes'] }}
          />
          <figcaption className="text-xs text-text-muted">
            {t('access.dev.agentsDevice')}
          </figcaption>
        </figure>
        <figure className="flex max-w-pane-max flex-col gap-2" data-testid="agents-specimen">
          <AgentsPage
            origin={origin}
            deviceGrant="first-party"
            orgs={orgs}
            prefs={prefs}
            now={now}
            onCreateToken={createToken}
            initialOpen={{ clients: ['claude', 'hermes'], token: true }}
          />
          <figcaption className="text-xs text-text-muted">{t('access.dev.agentsToken')}</figcaption>
        </figure>
        <figure className="flex max-w-pane-max flex-col gap-2" data-testid="agents-specimen">
          <AgentsPage
            origin={origin}
            deviceGrant={undefined}
            orgs={orgs}
            prefs={prefs}
            now={now}
            onCreateToken={createToken}
          />
          <figcaption className="text-xs text-text-muted">
            {t('access.dev.agentsLoading')}
          </figcaption>
        </figure>
      </Group>
      <Group title={t('access.dev.editor')} className="block">
        <div className="max-w-pane">
          <ConstraintEditor value={free} onChange={setFree} orgs={orgs} prefs={prefs} now={now} />
        </div>
      </Group>
      <Group title={t('access.dev.narrowOnly')} className="block">
        <div className="max-w-pane">
          {oauth && (
            <ConstraintEditor
              value={narrow}
              onChange={setNarrow}
              orgs={orgs}
              ceiling={ceilingForGrant(oauth)}
              newScopes={['tasks:write']}
              currentExpiresAt={oauth.expiresAt}
              prefs={prefs}
              now={now}
            />
          )}
        </div>
      </Group>
      <Group title={t('access.dev.phone')} className="block">
        <div className="max-w-pane-min rounded-lg border border-border bg-bg-app p-3">
          <ConstraintEditor value={phone} onChange={setPhone} orgs={orgs} prefs={prefs} now={now} />
        </div>
      </Group>
      <Group title={t('access.dev.device')} className="grid gap-6 desktop:grid-cols-2">
        {deviceStates.map(([label, state, initialValue]) => (
          <figure key={label} className="flex flex-col gap-2" data-testid="device-specimen">
            <DevicePage
              state={state}
              initialValue={initialValue}
              account="jannik@example.com"
              orgs={orgs}
              prefs={prefs}
              now={now}
              onSubmitCode={() => undefined}
              onApprove={noop}
              onDeny={noop}
              homeHref="#access"
              embedded
            />
            <figcaption className="text-xs text-text-muted">{label}</figcaption>
          </figure>
        ))}
      </Group>
      <Group title={t('access.dev.deviceAdmin')} className="block">
        <div className="max-w-pane">
          <DevicePage
            state={{
              kind: 'request',
              request: { ...request, requestedScopes: ['tasks:write', 'admin'] },
            }}
            account="jannik@example.com"
            isAdmin
            orgs={orgs}
            prefs={prefs}
            now={now}
            onSubmitCode={() => undefined}
            onApprove={noop}
            onDeny={noop}
            homeHref="#access"
            embedded
          />
        </div>
      </Group>
      <Group title={t('access.dev.consent')} className="grid gap-6 desktop:grid-cols-2">
        {consentStates.map(([label, state]) => (
          <figure key={label} className="flex flex-col gap-2">
            <ConsentPage
              state={state}
              account="jannik@example.com"
              orgs={orgs}
              prefs={prefs}
              now={now}
              onAllow={noop}
              onDeny={noop}
              onRetry={() => undefined}
              homeHref="#access"
              embedded
            />
            <figcaption className="text-xs text-text-muted">{label}</figcaption>
          </figure>
        ))}
      </Group>
      <Group title={t('access.dev.newTokenAdmin')} className="block">
        <div className="max-w-pane-max">
          <NewTokenForm
            orgs={orgs}
            offerAdmin
            prefs={prefs}
            now={now}
            onCancel={() => undefined}
            onCreate={noop}
          />
        </div>
      </Group>
      <Group title={t('access.dev.newTokenMcp')} className="block">
        <div className="max-w-pane-max">
          <NewTokenForm
            orgs={orgs}
            offerAdmin
            initialAudience="mcp"
            prefs={prefs}
            now={now}
            onCancel={() => undefined}
            onCreate={noop}
          />
        </div>
      </Group>
      <Group title={t('access.dev.identities')} className="grid gap-6 desktop:grid-cols-3">
        <div className="max-w-pane-max">
          <LinkedIdentitiesSection
            identities={identities}
            prefs={prefs}
            now={now}
            onUnlink={unlinked}
          />
        </div>
        <figure className="flex max-w-pane-max flex-col gap-2">
          <LinkedIdentitiesSection
            identities={identities.slice(0, 1)}
            prefs={prefs}
            now={now}
            onUnlink={async () => 'lastIdentity' as const}
          />
          <figcaption className="text-xs text-text-muted">
            {t('access.dev.identitiesLast')}
          </figcaption>
        </figure>
        <figure className="flex max-w-pane-max flex-col gap-2">
          <LinkedIdentitiesSection
            identities={identities}
            prefs={prefs}
            now={now}
            onUnlink={unlinked}
            initialConfirmingId={identities[1]?.id}
          />
          <figcaption className="text-xs text-text-muted">
            {t('access.dev.identitiesConfirm')}
          </figcaption>
        </figure>
        <figure className="flex max-w-pane-max flex-col gap-2">
          <LinkedIdentitiesSection
            identities={identities}
            prefs={prefs}
            now={now}
            onUnlink={unlinked}
            removed={removedIdentities}
            onAllow={allowed}
          />
          <figcaption className="text-xs text-text-muted">
            {t('access.dev.identitiesRemoved')}
          </figcaption>
        </figure>
        <figure className="flex max-w-pane-max flex-col gap-2">
          <LinkedIdentitiesSection
            identities={identities.slice(0, 1)}
            prefs={prefs}
            now={now}
            onUnlink={unlinked}
            removed={removedIdentities}
            onAllow={allowed}
            initialAllowingId={removedIdentities[0]?.id}
          />
          <figcaption className="text-xs text-text-muted">
            {t('access.dev.identitiesAllowConfirm')}
          </figcaption>
        </figure>
      </Group>
      <Group title={t('access.dev.apps')} className="block">
        <div className="max-w-pane-max">
          <ConnectedAppsSection
            id="dev-connected-apps"
            grants={grants}
            orgs={orgs}
            prefs={prefs}
            now={now}
            onCreateToken={async () => {
              throw new Error('kitchen sink');
            }}
            onUpdate={noop}
            onRevoke={noop}
          />
        </div>
      </Group>
      <Group title={t('access.dev.tokenCreated')} className="block">
        <div className="max-w-pane-max">
          {created && (
            <ConnectedAppsSection
              id="dev-token-created"
              grants={grants.slice(0, 2)}
              orgs={orgs}
              prefs={prefs}
              now={now}
              initialMode={{
                kind: 'created',
                created: { token: 'rooster_pat_ab12Xk9fQ2mLr7TzW4vHsN8cJd3Pe6Yb', grant: created },
              }}
              onCreateToken={async () => {
                throw new Error('kitchen sink');
              }}
              onUpdate={noop}
              onRevoke={noop}
            />
          )}
        </div>
      </Group>
      <Group title={t('access.dev.tokenCreatedMcp')} className="block">
        <div className="max-w-pane-max">
          {mcpToken && (
            <ConnectedAppsSection
              id="dev-mcp-token-created"
              grants={[mcpToken]}
              orgs={orgs}
              prefs={prefs}
              now={now}
              baseUrl="https://rooster.example.com"
              initialMode={{
                kind: 'created',
                created: { token: 'rooster_pat_m7q2Hd8sK3pXw9TfL2vRnB6cJy4Qe1Za', grant: mcpToken },
              }}
              onCreateToken={async () => {
                throw new Error('kitchen sink');
              }}
              onUpdate={noop}
              onRevoke={noop}
            />
          )}
        </div>
      </Group>
      <Group title={t('access.dev.empty')} className="block">
        <div className="max-w-pane-max">
          <ConnectedAppsSection
            id="dev-apps-empty"
            grants={[]}
            orgs={orgs}
            prefs={prefs}
            now={now}
            onCreateToken={async () => {
              throw new Error('kitchen sink');
            }}
            onUpdate={noop}
            onRevoke={noop}
          />
        </div>
      </Group>
    </Section>
  );
}

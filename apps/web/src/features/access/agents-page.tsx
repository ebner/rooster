import type { TokenCreate } from '@rooster/core/schemas';
import type { TFunction } from 'i18next';
import { ChevronDown, Copy } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { Button as AriaButton, Link } from 'react-aria-components';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/cn';
import type { DisplayPrefs } from '../../lib/format';
import { Button, buttonVariants, iconStrokeWidth } from '../../ui/button';
import { Skeleton } from '../../ui/skeleton';
import { SettingsSection } from '../settings/settings-section';
import { paths } from '../shell/paths';
import { type CreatedToken, NewTokenForm, TokenReveal } from './connected-apps';
import { CodeLine, CopiedStatus, useCopy } from './copy-block';
import type { GrantOrgOption } from './grant-model';

/** `ROOSTER_OAUTH_DEVICE` as `/meta` reports it (ADR 0080). */
export type DeviceGrantSetting = 'off' | 'first-party' | 'all';

/** The addresses an agent needs, all on this instance's origin. */
export function agentUrls(origin: string) {
  const base = origin.replace(/\/+$/, '');
  return {
    base,
    mcp: `${base}/mcp`,
    device: `${base}/device`,
    skill: `${base}/.well-known/agent-skills/rooster/SKILL.md`,
    /** This page: where the user makes an MCP token when the agent can't sign in. */
    agents: `${base}/settings/agents`,
  };
}

/**
 * The message to paste into an agent's chat (ADR 0080 §3): add the MCP server with OAuth,
 * install the skill, confirm by listing today. With the device grant open to every client
 * the agent may sign in with a code the user approves on `/device`; otherwise it falls back to
 * asking the user to make an MCP token at the bottom of the page and configure it themselves.
 */
export function agentMessage(
  t: TFunction<'settings'>,
  origin: string,
  deviceGrant: DeviceGrantSetting,
): string {
  const urls = agentUrls(origin);
  const steps =
    deviceGrant === 'all'
      ? [
          t('agents.message.addDevice', { mcpUrl: urls.mcp }),
          t('agents.message.approveDevice', { deviceUrl: urls.device }),
        ]
      : [
          t('agents.message.addBrowser', { mcpUrl: urls.mcp }),
          // The user puts the token into the client's config: never the chat, whose transcript
          // would keep a reusable credential.
          t('agents.message.askToken', { tokenUrl: urls.agents }),
        ];
  // Optional: an operator can turn discovery off (`ROOSTER_AGENT_DISCOVERY=off`, a 404).
  steps.push(t('agents.message.skill', { skillUrl: urls.skill }), t('agents.message.confirm'));
  return [
    t('agents.message.intro', { url: urls.base }),
    ...steps.map((step, index) => `${index + 1}. ${step}`),
  ].join('\n');
}

export type AgentClientId = 'claude' | 'codex' | 'desktop' | 'hermes' | 'other';

interface ClientLine {
  /** An i18n key under `settings:`. */
  label: 'agents.line.add' | 'agents.line.signIn' | 'agents.line.config' | 'agents.line.url';
  text: string;
}

export interface AgentClientSetup {
  id: AgentClientId;
  lines: ClientLine[];
  /** Prose after the lines: how signing in goes for this client. */
  note: string;
}

/**
 * Setup per client (ADR 0080 §3), each needing only the `/mcp` URL: the commands and config
 * are built here, not in the catalogs, so they stay exact in every language.
 */
/** The capabilities a task agent usually needs: everything but deleting and `admin`. */
const HERMES_SCOPES =
  'tasks:read tasks:write comments:write tasks:assign groups:write notifications:read offline_access';

export function agentClientSetups(
  t: TFunction<'settings'>,
  origin: string,
  deviceGrant: DeviceGrantSetting,
): AgentClientSetup[] {
  const urls = agentUrls(origin);
  const hermesDevice = deviceGrant === 'all';
  return [
    {
      id: 'claude',
      lines: [
        { label: 'agents.line.add', text: `claude mcp add --transport http rooster ${urls.mcp}` },
        { label: 'agents.line.signIn', text: 'claude mcp login rooster' },
      ],
      note: t('agents.clients.claude.note'),
    },
    {
      id: 'codex',
      lines: [
        { label: 'agents.line.add', text: `codex mcp add rooster --url ${urls.mcp}` },
        { label: 'agents.line.signIn', text: 'codex mcp login rooster' },
      ],
      note: t('agents.clients.codex.note'),
    },
    {
      id: 'desktop',
      lines: [{ label: 'agents.line.url', text: urls.mcp }],
      note: t('agents.clients.desktop.note'),
    },
    hermesDevice
      ? {
          id: 'hermes',
          lines: [
            {
              label: 'agents.line.config',
              text: [
                'mcp_servers:',
                '  rooster:',
                `    url: ${urls.mcp}`,
                '    auth: oauth',
                '    oauth:',
                '      flow: device',
                // Without a scope rooster offers every capability but ticks only read; asking
                // for these ticks them on the approval page (deleting stays the user's choice).
                `      scope: "${HERMES_SCOPES}"`,
              ].join('\n'),
            },
            { label: 'agents.line.signIn', text: 'hermes mcp login rooster --flow device' },
          ],
          note: t('agents.clients.hermes.note', { deviceUrl: urls.device }),
        }
      : { id: 'hermes', lines: [], note: t('agents.clients.hermes.noDevice') },
    {
      id: 'other',
      lines: [{ label: 'agents.line.url', text: urls.mcp }],
      note: t('agents.clients.other.note'),
    },
  ];
}

const clientNames = {
  claude: 'agents.clients.claude.name',
  codex: 'agents.clients.codex.name',
  desktop: 'agents.clients.desktop.name',
  hermes: 'agents.clients.hermes.name',
  other: 'agents.clients.other.name',
} as const satisfies Record<AgentClientId, string>;

export interface AgentsPageProps {
  /** This instance's origin, e.g. `https://rooster.example.com`. */
  origin: string;
  /** Who may use the device grant (`/meta`); undefined while it loads. */
  deviceGrant: DeviceGrantSetting | undefined;
  orgs: readonly GrantOrgOption[];
  prefs: DisplayPrefs;
  now: number;
  /** Resolves with the new token, or rejects (the form stays open). */
  onCreateToken: (input: TokenCreate) => Promise<CreatedToken>;
  /** Kitchen sink and tests: clients shown open, and the token panel open. */
  initialOpen?: { clients?: readonly AgentClientId[]; token?: boolean } | undefined;
}

/**
 * Settings → AI agents (Phase 14, ADR 0080 §3, AC-14.4): first a message to paste into the
 * agent's chat, then setup per client that needs only the URL, and last, behind a disclosure,
 * an MCP token for agents that can't sign in by themselves. Online-only, like Connected apps.
 */
export function AgentsPage({
  origin,
  deviceGrant,
  orgs,
  prefs,
  now,
  onCreateToken,
  initialOpen,
}: AgentsPageProps) {
  const { t } = useTranslation('settings');
  return (
    <div className="flex flex-col gap-12" data-testid="agents-page">
      <SettingsSection
        title={t('nav.agents')}
        isPageTitle
        description={
          <div className="flex flex-col items-start gap-2">
            <p>{t('agents.lead')}</p>
            <Link
              href={paths.connectedApps()}
              className={cn(buttonVariants({ variant: 'link', size: 'md' }))}
              data-testid="agents-manage"
            >
              {t('agents.manage')}
            </Link>
          </div>
        }
      >
        <AgentMessage origin={origin} deviceGrant={deviceGrant} />
      </SettingsSection>
      <SettingsSection title={t('agents.clients.title')} description={t('agents.clients.body')}>
        {deviceGrant === undefined ? (
          <Skeleton className="h-control w-full" />
        ) : (
          <ClientList
            origin={origin}
            deviceGrant={deviceGrant}
            initialOpen={initialOpen?.clients ?? []}
          />
        )}
      </SettingsSection>
      <TokenDisclosure
        origin={origin}
        orgs={orgs}
        prefs={prefs}
        now={now}
        onCreateToken={onCreateToken}
        initialOpen={initialOpen?.token ?? false}
      />
    </div>
  );
}

function AgentMessage({
  origin,
  deviceGrant,
}: {
  origin: string;
  deviceGrant: DeviceGrantSetting | undefined;
}) {
  const { t } = useTranslation('settings');
  const titleId = useId();
  const { copied, copy } = useCopy();
  const textRef = useRef<HTMLParagraphElement>(null);
  // While `/meta` loads, nothing copyable: the message could still change its variant.
  const message = deviceGrant === undefined ? null : agentMessage(t, origin, deviceGrant);
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-md border border-border bg-bg-elevated p-4"
      data-testid="agent-message"
      data-variant={deviceGrant === 'all' ? 'device' : deviceGrant ? 'token' : undefined}
    >
      <div className="flex flex-col gap-0.5">
        <h3 id={titleId} className="text-md font-medium">
          {t('agents.message.title')}
        </h3>
        <p className="text-sm text-text-secondary">
          {deviceGrant === 'all' ? t('agents.message.bodyDevice') : t('agents.message.bodyToken')}
        </p>
      </div>
      {message === null ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : (
        <p
          ref={textRef}
          className="rounded-sm bg-bg-subtle px-3 py-2 text-sm break-words whitespace-pre-wrap text-text"
          data-testid="agent-message-text"
        >
          {message}
        </p>
      )}
      <div>
        <Button
          variant="primary"
          icon={Copy}
          isDisabled={message === null}
          onPress={() => (message === null ? undefined : copy(message, textRef.current))}
          data-testid="agent-message-copy"
        >
          {copied ? t('agents.message.copied') : t('agents.message.copy')}
        </Button>
        <CopiedStatus
          copied={copied}
          label={t('agents.message.copied')}
          data-testid="agent-message-status"
        />
      </div>
    </section>
  );
}

/** One row per client; Enter or Space opens its setup under it (02 §1: no modals). */
function ClientList({
  origin,
  deviceGrant,
  initialOpen,
}: {
  origin: string;
  deviceGrant: DeviceGrantSetting;
  initialOpen: readonly AgentClientId[];
}) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState<ReadonlySet<AgentClientId>>(() => new Set(initialOpen));
  const toggle = (id: AgentClientId) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <ul className="flex flex-col divide-y divide-border border-y border-border">
      {agentClientSetups(t, origin, deviceGrant).map((setup) => (
        <li key={setup.id} data-testid={`agent-client-${setup.id}`}>
          <Disclosure
            title={t(clientNames[setup.id])}
            open={open.has(setup.id)}
            onToggle={() => toggle(setup.id)}
          >
            <div className="flex flex-col gap-3 pb-4">
              {setup.lines.map((line) => (
                <CodeLine
                  key={`${line.label}:${line.text}`}
                  label={t(line.label)}
                  text={line.text}
                  data-testid="agent-client-line"
                />
              ))}
              <p className="text-sm text-text-secondary">{setup.note}</p>
            </div>
          </Disclosure>
        </li>
      ))}
    </ul>
  );
}

/** A heading-level toggle and the panel it shows (WAI-ARIA disclosure). */
function Disclosure({
  title,
  description,
  level = 3,
  open,
  isDisabled = false,
  onToggle,
  children,
  'data-testid': testId,
}: {
  title: string;
  description?: string;
  /** 2 for a page-level block (the token), 3 under a section. */
  level?: 2 | 3;
  /** The toggle can't be pressed (the panel is busy). */
  isDisabled?: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
  'data-testid'?: string;
}) {
  const panelId = useId();
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <div className="flex flex-col">
      <Heading>
        <AriaButton
          aria-expanded={open}
          aria-controls={panelId}
          isDisabled={isDisabled}
          onPress={onToggle}
          className={cn(
            'group/toggle flex min-h-hit-touch w-full cursor-default items-center disabled:cursor-not-allowed gap-2 rounded-sm py-2 text-start text-text',
            '-outline-offset-2 outline-none focus-ring:outline-2 focus-ring:outline-border-focus',
          )}
          {...(testId ? { 'data-testid': testId } : {})}
        >
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-icon-subtle transition duration-(--dur-fast) ease-standard',
              'group-hover/toggle:text-text-secondary',
              !open && '-rotate-90',
            )}
            strokeWidth={iconStrokeWidth}
            aria-hidden
          />
          <span className="flex min-w-0 flex-col">
            <span className={level === 2 ? 'text-lg' : 'text-sm font-medium'}>{title}</span>
            {description && <span className="text-sm text-text-muted">{description}</span>}
          </span>
        </AriaButton>
      </Heading>
      <div id={panelId} hidden={!open} className="ps-6">
        {open && children}
      </div>
    </div>
  );
}

/**
 * The advanced path (ADR 0080 §3): an MCP token, made with Connected apps' own form and shown
 * once with its setup lines. Done closes the panel; the token is listed in Connected apps.
 */
function TokenDisclosure({
  origin,
  orgs,
  prefs,
  now,
  onCreateToken,
  initialOpen,
}: {
  origin: string;
  orgs: readonly GrantOrgOption[];
  prefs: DisplayPrefs;
  now: number;
  onCreateToken: (input: TokenCreate) => Promise<CreatedToken>;
  initialOpen: boolean;
}) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState(initialOpen);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  // While the token is being made the panel stays open (Cancel, Escape and the toggle do
  // nothing): the answer carries the only copy of the secret, so it must land in the panel
  // that asked for it, not in a later, reopened one.
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const toggleRef = useRef<HTMLDivElement>(null);
  const close = () => {
    if (creatingRef.current) return;
    setOpen(false);
    setCreated(null);
    // Back to the toggle, so the keyboard doesn't fall to the top of the page.
    toggleRef.current?.querySelector<HTMLElement>('[aria-expanded]')?.focus();
  };
  return (
    <div data-testid="agent-token">
      <div ref={toggleRef} className="border-y border-border">
        <Disclosure
          title={t('agents.token.title')}
          description={t('agents.token.body')}
          level={2}
          open={open}
          isDisabled={creating}
          onToggle={() => (open ? close() : setOpen(true))}
          data-testid="agent-token-toggle"
        >
          <div className="pb-4">
            {created ? (
              <TokenReveal created={created} onDone={close} baseUrl={origin} />
            ) : (
              <NewTokenForm
                orgs={orgs}
                prefs={prefs}
                now={now}
                initialAudience="mcp"
                audienceChoice={false}
                onCancel={close}
                onCreate={async (input) => {
                  creatingRef.current = true;
                  setCreating(true);
                  try {
                    setCreated(await onCreateToken(input));
                  } finally {
                    creatingRef.current = false;
                    setCreating(false);
                  }
                }}
              />
            )}
          </div>
        </Disclosure>
      </div>
    </div>
  );
}

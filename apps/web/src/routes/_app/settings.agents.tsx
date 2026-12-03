import { createFileRoute } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useDisplayPrefs, useServerFeatures } from '../../data';
import { useCreateToken, useGrantOrgs } from '../../data/grants';
import { AgentsPage } from '../../features/access/agents-page';
import { toast } from '../../ui/toast';

/**
 * Settings → AI agents (Phase 14, ADR 0080 §3, AC-14.4): the message to paste into an agent's
 * chat, setup per client, and an MCP token as the advanced path. Online-only.
 */
export const Route = createFileRoute('/_app/settings/agents')({
  component: AgentsRoute,
});

function AgentsRoute() {
  const { t } = useTranslation('settings');
  const prefs = useDisplayPrefs();
  const features = useServerFeatures();
  const orgs = useGrantOrgs();
  const createToken = useCreateToken();
  // A `/meta` that failed counts as the defaults of an older server: the token variant, which
  // works whatever the server allows.
  const deviceGrant = features.data?.oauthDevice ?? (features.error ? 'first-party' : undefined);
  return (
    <AgentsPage
      origin={globalThis.location.origin}
      deviceGrant={deviceGrant}
      orgs={orgs}
      prefs={prefs}
      now={Date.now()}
      onCreateToken={(input) =>
        createToken.mutateAsync(input).catch((error: unknown) => {
          toast({ message: t('access.apps.createFailed'), tone: 'danger' });
          throw error;
        })
      }
    />
  );
}

import { isLocale, type Locale } from '@rooster/i18n/core';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { DisplayPrefs } from '../lib/format';
import { setLocale } from '../lib/i18n';
import { api, unwrap } from './http';
import { toMe } from './mappers';
import { queryKeys } from './query-keys';
import { sessionScope } from './session-events';
import type { Me, MutationResult, OrgReorderIntent, ProfilePatch, QueryResult } from './types';

/** `GET /me`; also the auth probe of the route guards (401 → `/login`). */
export const meQueryOptions = queryOptions({
  queryKey: queryKeys.me,
  queryFn: async () => toMe(await unwrap(api.GET('/api/v1/me'))),
  staleTime: 30_000,
  retry: false,
});

export function useMe(): QueryResult<Me> {
  return useQuery(meQueryOptions);
}

/** What the server can deliver (`GET /meta` `features`): AC-7.3 hides email without SMTP. */
export interface ServerFeatures {
  email: boolean;
  push: boolean;
  /** Phase 14 (ADR 0080): agents may register themselves (DCR). An older server: false. */
  oauthDcr: boolean;
  /**
   * Phase 14 (ADR 0080): who may sign in with a device code; `all` lets third-party agents.
   * An older server doesn't say, so it counts as `first-party` (its default).
   */
  oauthDevice: 'off' | 'first-party' | 'all';
}

/**
 * `GET /meta` → `features`. Its own key under `meta`: the login page caches the providers
 * under `['meta']` itself. The configuration only changes with a restart.
 */
export function useServerFeatures(): QueryResult<ServerFeatures> {
  return useQuery({
    queryKey: [...queryKeys.meta, 'features'],
    queryFn: async () => {
      const { features } = await unwrap(api.GET('/api/v1/meta'));
      return {
        email: features.email,
        push: features.push,
        oauthDcr: features.oauthDcr ?? false,
        oauthDevice: features.oauthDevice ?? 'first-party',
      };
    },
    staleTime: 5 * 60_000,
  });
}

/** `PATCH /me`. */
export function useUpdateProfile(): MutationResult<ProfilePatch> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: ProfilePatch) => {
      const session = sessionScope();
      const me = await unwrap(api.PATCH('/api/v1/me', { body: patch }));
      // A profile written back after the session ended would count as signed in (ADR 0051).
      if (!session.stale()) queryClient.setQueryData(queryKeys.me, toMe(me));
    },
  });
}

/** Switches the UI language immediately and stores it on the profile. */
export function useChangeLocale(): MutationResult<Locale> {
  const queryClient = useQueryClient();
  const update = useUpdateProfile();
  return {
    isPending: update.isPending,
    mutateAsync: async (locale: Locale) => {
      // Update the cached profile first: the shell follows the profile's language.
      queryClient.setQueryData<Me>(queryKeys.me, (me) =>
        me ? { ...me, user: { ...me.user, locale } } : me,
      );
      await setLocale(locale);
      await update.mutateAsync({ locale });
    },
  };
}

/**
 * Applies `fn` to the cached `/me`; returns the previous value for rollback, which `rollback`
 * writes back only while the session lasts: a profile restored after a 401 or a sign-out
 * cleared it would count as signed in again (ADR 0051).
 */
function useOptimisticMe() {
  const queryClient = useQueryClient();
  const apply = async (fn: (me: Me) => Me) => {
    const session = sessionScope();
    await queryClient.cancelQueries({ queryKey: queryKeys.me });
    const previous = queryClient.getQueryData<Me>(queryKeys.me);
    if (previous) queryClient.setQueryData(queryKeys.me, fn(previous));
    return { previous, session };
  };
  const rollback = (context: Awaited<ReturnType<typeof apply>> | undefined) => {
    if (context?.previous && !context.session.stale()) {
      queryClient.setQueryData(queryKeys.me, context.previous);
    }
  };
  return { apply, rollback };
}

/** `PUT /me/org-order`, optimistic, rolled back on failure. */
export function useReorderOrg(): MutationResult<OrgReorderIntent> {
  const queryClient = useQueryClient();
  const optimistic = useOptimisticMe();
  return useMutation({
    mutationFn: async (intent: OrgReorderIntent) => {
      await unwrap(api.PUT('/api/v1/me/org-order', { body: intent }));
    },
    onMutate: ({ orgId, afterId }) =>
      optimistic.apply((me) => {
        const moved = me.orgs.find((o) => o.id === orgId);
        if (!moved) return me;
        const rest = me.orgs.filter((o) => o.id !== orgId);
        rest.splice(afterId === null ? 0 : rest.findIndex((o) => o.id === afterId) + 1, 0, moved);
        return { ...me, orgs: rest };
      }),
    onError: (_error, _intent, context) => optimistic.rollback(context),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.me }),
  });
}

/** `PATCH /me/orgs/:orgId` `{collapsed}`, optimistic. */
export function useSetOrgCollapsed(): MutationResult<{ orgId: string; collapsed: boolean }> {
  const optimistic = useOptimisticMe();
  return useMutation({
    mutationFn: async ({ orgId, collapsed }: { orgId: string; collapsed: boolean }) => {
      await unwrap(
        api.PATCH('/api/v1/me/orgs/{orgId}', { params: { path: { orgId } }, body: { collapsed } }),
      );
    },
    onMutate: ({ orgId, collapsed }) =>
      optimistic.apply((me) => ({
        ...me,
        orgs: me.orgs.map((o) => (o.id === orgId ? { ...o, collapsed } : o)),
      })),
    onError: (_error, _vars, context) => optimistic.rollback(context),
  });
}

/** The viewer's display settings for dates and times; the UI language wins over the stored one. */
export function useDisplayPrefs(): DisplayPrefs {
  const { i18n } = useTranslation();
  const user = useMe().data?.user;
  const locale: Locale = isLocale(i18n.language) ? i18n.language : 'en';
  return useMemo(
    () => ({
      locale,
      timezone: user?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      dateFormat: user?.dateFormat ?? 'MMM d',
      timeFormat: user?.timeFormat ?? '24h',
    }),
    [locale, user?.timezone, user?.dateFormat, user?.timeFormat],
  );
}

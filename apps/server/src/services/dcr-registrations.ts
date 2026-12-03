import {
  and,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  type SQL,
} from 'drizzle-orm';
import {
  accessGrant,
  deviceCode,
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
} from '../db/schema/index.ts';
import { immediate, readOnly, type ServiceDeps, type Tx } from './context.ts';
import { DEVICE_CODE_TTL_MS } from './device-codes.ts';
import { CLI_CLIENT_ID, DEVICE_CODE_GRANT_TYPE } from './grant-service.ts';
import { jsonList } from './oauth-grants.ts';

// Phase 14 (ADR 0080, 11 §4.2): Dynamic Client Registration is on by default, so registration
// is an anonymous write anyone can make. A registration grants nothing until its user approves
// it; these guards keep the ones nobody approves from piling up: they expire after a day, and
// the number of unused ones is capped per client address and for the instance.

/** A registration no grant has used is deleted this long after it was made. */
export const DCR_UNUSED_TTL_MS = 24 * 60 * 60_000;
/** Unused registrations one client address may make within `DCR_UNUSED_TTL_MS`. */
export const DCR_PER_ADDRESS_MAX = 20;
/** Unused registrations the instance keeps at most. */
export const DCR_INSTANCE_MAX = 5000;
/** Past the instance cap, a client is told to come back after the next cleanup run. */
const INSTANCE_RETRY_AFTER_MS = 60 * 60_000;

/** A reserved registration: in flight until `complete` or `release`. */
export interface DcrSlot {
  readonly address: string;
  readonly at: number;
  clientId: string | null;
}

export type DcrReservation = { ok: true; slot: DcrSlot } | { ok: false; retryAfterMs: number };

/**
 * Clients registered through DCR: no discovery id (CIMD clients have one) and not the seeded
 * first-party `rooster-cli`.
 */
function isDynamic(): SQL {
  return and(isNull(oauthClient.clientDiscoveryId), ne(oauthClient.clientId, CLI_CLIENT_ID)) as SQL;
}

/**
 * Registrations no grant has used: no grant (live or revoked), consent or token names them.
 * A device code in progress does not count as use: anyone can start one, and the user has not
 * approved anything yet.
 */
function unusedWhere(tx: Tx): SQL {
  return and(
    isDynamic(),
    notInArray(
      oauthClient.clientId,
      tx
        .select({ id: accessGrant.clientId })
        .from(accessGrant)
        .where(isNotNull(accessGrant.clientId)),
    ),
    notInArray(oauthClient.clientId, tx.select({ id: oauthConsent.clientId }).from(oauthConsent)),
    notInArray(
      oauthClient.clientId,
      tx.select({ id: oauthRefreshToken.clientId }).from(oauthRefreshToken),
    ),
    notInArray(
      oauthClient.clientId,
      tx.select({ id: oauthAccessToken.clientId }).from(oauthAccessToken),
    ),
  ) as SQL;
}

/**
 * The guards on Dynamic Client Registration (ADR 0080). The instance cap and the expiry read the
 * database, so they hold across restarts. The per-address cap is kept in memory like the other
 * limiters (one process serves the instance, 04 §1): it records which registrations an address
 * made and counts those still unused, so a restart forgets addresses but never lets the instance
 * exceed its cap. Reserving is synchronous, so concurrent registrations from one address cannot
 * all pass the check before any of them is stored.
 */
export class DcrRegistrations {
  private readonly byAddress = new Map<string, DcrSlot[]>();
  private inFlight = 0;
  private lastSweep = 0;

  constructor(private readonly deps: ServiceDeps) {}

  /**
   * Takes a slot for a registration from `address` (the client IP), or says how long to wait:
   * at most `DCR_PER_ADDRESS_MAX` unused registrations per address within a day, and
   * `DCR_INSTANCE_MAX` unused for the instance, in-flight ones included.
   */
  reserve(address: string, now: number = this.deps.clock()): DcrReservation {
    this.sweep(now);
    const since = now - DCR_UNUSED_TTL_MS;
    const recent = (this.byAddress.get(address) ?? []).filter((s) => s.at > since);
    const made = recent.flatMap((s) => (s.clientId === null ? [] : [s.clientId]));
    const unused = new Set(this.unusedAmong(made));
    const counting = recent.filter((s) => s.clientId === null || unused.has(s.clientId));
    // A bucket exists only while it holds a slot: refused or idle addresses take no memory.
    if (counting.length === 0) this.byAddress.delete(address);
    else this.byAddress.set(address, counting);
    if (counting.length >= DCR_PER_ADDRESS_MAX) {
      const oldest = counting[0]?.at ?? now;
      return { ok: false, retryAfterMs: Math.max(1000, oldest + DCR_UNUSED_TTL_MS - now) };
    }
    if (this.unusedCount() + this.inFlight >= DCR_INSTANCE_MAX) {
      return { ok: false, retryAfterMs: INSTANCE_RETRY_AFTER_MS };
    }
    const slot: DcrSlot = { address, at: now, clientId: null };
    this.byAddress.set(address, [...counting, slot]);
    this.inFlight += 1;
    return { ok: true, slot };
  }

  /** The registration of `slot` was stored as `clientId`. */
  complete(slot: DcrSlot, clientId: string): void {
    if (slot.clientId !== null) return;
    slot.clientId = clientId;
    this.inFlight -= 1;
  }

  /** The registration of `slot` was refused or failed: it does not count. */
  release(slot: DcrSlot): void {
    if (slot.clientId !== null) return;
    this.inFlight -= 1;
    const list = this.byAddress.get(slot.address);
    if (list === undefined) return;
    const rest = list.filter((s) => s !== slot);
    if (rest.length === 0) this.byAddress.delete(slot.address);
    else this.byAddress.set(slot.address, rest);
  }

  /** A self-registered client, as stored; undefined for any other client id. */
  private dynamicClient(clientId: string) {
    return readOnly(this.deps.db, (tx) =>
      tx
        .select({ grantTypes: oauthClient.grantTypes, redirectUris: oauthClient.redirectUris })
        .from(oauthClient)
        .where(and(eq(oauthClient.clientId, clientId), isDynamic()))
        .get(),
    );
  }

  /** A client that registered itself (DCR). */
  isRegistered(clientId: string): boolean {
    return this.dynamicClient(clientId) !== undefined;
  }

  /** A self-registered client that registered for the device grant (11 §9.1). */
  isDeviceClient(clientId: string): boolean {
    const row = this.dynamicClient(clientId);
    return row !== undefined && jsonList(row.grantTypes).includes(DEVICE_CODE_GRANT_TYPE);
  }

  /**
   * A self-registered client without redirect URIs: it registered for the device grant only, so
   * the authorization code flow does not know it (`invalid_client`, as for CIMD device clients).
   */
  isDeviceOnly(clientId: string): boolean {
    const row = this.dynamicClient(clientId);
    return row !== undefined && jsonList(row.redirectUris).length === 0;
  }

  /** How many addresses the per-address cap tracks (memory bound; diagnostics and tests). */
  trackedAddresses(): number {
    return this.byAddress.size;
  }

  /** How many registrations no grant has used, of any age. */
  unusedCount(): number {
    return readOnly(this.deps.db, (tx) => {
      const row = tx.select({ n: count() }).from(oauthClient).where(unusedWhere(tx)).get();
      return row?.n ?? 0;
    });
  }

  /** The DCR clients among `clientIds` that no grant has used (still registered). */
  unusedAmong(clientIds: readonly string[]): string[] {
    if (clientIds.length === 0) return [];
    return readOnly(this.deps.db, (tx) =>
      tx
        .select({ id: oauthClient.clientId })
        .from(oauthClient)
        .where(and(inArray(oauthClient.clientId, [...clientIds]), unusedWhere(tx)))
        .all()
        .map((r) => r.id),
    );
  }

  /**
   * The cleanup job: deletes registrations no grant has used that are older than a day. One
   * with a device code still in progress is kept while that code lives (the user may be typing
   * it), but never past a day plus one code lifetime: a client that keeps asking for codes does
   * not keep an unapproved registration alive. A registration any grant, consent or token ever
   * named is never deleted.
   */
  expireUnused(now: number = this.deps.clock()): number {
    const cutoff = new Date(now - DCR_UNUSED_TTL_MS);
    const hardCutoff = new Date(now - DCR_UNUSED_TTL_MS - DEVICE_CODE_TTL_MS);
    return immediate(this.deps.db, (tx) => {
      const pending = tx
        .select({ id: deviceCode.oauthClientId })
        .from(deviceCode)
        .where(and(isNotNull(deviceCode.oauthClientId), gt(deviceCode.expiresAt, new Date(now))));
      const stale = tx
        .select({ id: oauthClient.clientId })
        .from(oauthClient)
        .where(
          and(
            unusedWhere(tx),
            or(
              lt(oauthClient.createdAt, hardCutoff),
              and(lt(oauthClient.createdAt, cutoff), notInArray(oauthClient.clientId, pending)),
            ),
          ),
        )
        .all()
        .map((r) => r.id);
      if (stale.length === 0) return 0;
      // Their device codes go with them (no foreign key): a pending code of a deleted client
      // must not be approvable. Their resource links cascade; nothing else names an unused one.
      tx.delete(deviceCode).where(inArray(deviceCode.oauthClientId, stale)).run();
      return tx.delete(oauthClient).where(inArray(oauthClient.clientId, stale)).run().changes;
    });
  }

  /** Forgets addresses whose registrations have all left the window. */
  private sweep(now: number): void {
    if (now - this.lastSweep < 60 * 60_000) return;
    this.lastSweep = now;
    const since = now - DCR_UNUSED_TTL_MS;
    for (const [address, list] of this.byAddress) {
      if (list.every((s) => s.clientId !== null && s.at <= since)) this.byAddress.delete(address);
    }
  }
}

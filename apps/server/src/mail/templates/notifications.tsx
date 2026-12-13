import type { DescribedNotification } from '../describe.ts';
import { Button, ItemList, Layout, type LayoutProps, styles } from './layout.tsx';

type Frame = Omit<LayoutProps, 'children' | 'preview'>;

/** The event, and the task's org when the recipient is in several ("Ann assigned … · Kestrel"). */
export function eventLine(item: Pick<DescribedNotification, 'event' | 'org'>): string {
  return item.org === undefined ? item.event : `${item.event} · ${item.org}`;
}

/** One notification, sent at once (`emailMode: 'immediate'`). */
export function NotificationEmail(props: Frame & { item: DescribedNotification; url: string }) {
  const { t, item } = props;
  return (
    <Layout {...props} preview={`${item.event}: ${item.subject}`}>
      <p style={styles.secondary}>{eventLine(item)}</p>
      <p style={{ ...styles.heading, marginTop: '8px' }}>{item.subject}</p>
      {item.quote === undefined ? null : (
        <p style={{ ...styles.body, marginTop: '16px' }}>{item.quote}</p>
      )}
      <Button href={props.url}>
        {item.action ?? (item.path === '/inbox' ? t('action.openInbox') : t('action.openTask'))}
      </Button>
    </Layout>
  );
}

export type BatchItem = DescribedNotification & { key: string; url: string };

/** One org's part of a batch; `org` is null when the batch has a single org. */
export interface BatchGroup {
  key: string;
  org: string | null;
  items: readonly BatchItem[];
}

/**
 * Several notifications in one email (`emailMode: 'batch'`, every 15 minutes). A batch over
 * several orgs comes in groups, one per org with its name as a header, in sidebar order.
 */
export function BatchEmail(
  props: Frame & { heading: string; groups: readonly BatchGroup[]; inboxUrl: string },
) {
  const { t, groups } = props;
  const all = groups.flatMap((g) => g.items);
  return (
    <Layout {...props} preview={all.map((i) => i.event).join(' · ')}>
      <p style={styles.heading}>{props.heading}</p>
      {groups.map((group) => (
        <div key={group.key} style={{ marginTop: group.org === null ? '8px' : '24px' }}>
          {group.org === null ? null : (
            <p style={{ ...styles.secondary, fontWeight: 600 }}>{group.org}</p>
          )}
          <ItemList
            items={group.items.map((i) => ({
              key: i.key,
              title: i.subject,
              url: i.url,
              meta: i.event,
              ...(i.quote === undefined ? {} : { quote: i.quote }),
            }))}
          />
        </div>
      ))}
      <Button href={props.inboxUrl}>{t('action.openInbox')}</Button>
    </Layout>
  );
}

import type { SmartView } from '@rooster/core/views';
import { createContext, useContext } from 'react';
import type { Org } from '../../data/types';
import type { ViewerDateContext } from '../dates';
import type { ListController } from './controller';

export interface ListContextValue {
  controller: ListController;
  dateCtx: ViewerDateContext;
  /** 02 §8.1: title parsing (a Settings toggle from P9). */
  parseTitles: boolean;
  /** Sorted views disable dragging (none in P2). */
  dragEnabled: boolean;
  /** Opens the detail pane on a task (row body click, O, Tab+Enter); `focus` moves focus there. */
  onOpenTask?: ((taskId: string, focus: boolean) => void) | undefined;
  /** The `aria-level` rows start at (2 in My tasks; the pane's subtask list starts deeper). */
  baseLevel?: number | undefined;
  /**
   * The phone layout (02 §13): a tap opens the detail sheet instead of editing the title, and
   * pickers open as bottom sheets instead of anchored popovers.
   */
  mobile?: boolean | undefined;
  /** A smart view (02 §10): drafts read `>Group`; there are no groups to make with a colon. */
  view?: SmartView | undefined;
  /**
   * A shared org (P6): new tasks read `@name`, and rows can show assignees. False in a
   * personal org, which shows no collaboration UI (FR-COL-6).
   */
  shared?: boolean | undefined;
  /** Everyone's tasks (02 §11): every row shows its assignee; no groups to make or move to. */
  everyone?: boolean | undefined;
  /**
   * Phase 13 (ADR 0073 A2): All organisations: the viewer's orgs by id, for each row's org
   * chip and accessible name. Absent in an org's own lists.
   */
  orgs?: ReadonlyMap<string, Org> | undefined;
  /**
   * The list drives a detail pane, so Alt+Enter on a new row's title opens the task's
   * description there; its drafts show the hint (ADR 0079). Not the pane's own subtask list.
   */
  descriptionHint?: boolean | undefined;
}

export const ListContext = createContext<ListContextValue | null>(null);

export function useListContext(): ListContextValue {
  const value = useContext(ListContext);
  if (!value) throw new Error('useListContext outside <ListContext>');
  return value;
}

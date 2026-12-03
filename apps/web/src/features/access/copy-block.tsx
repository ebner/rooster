import { Copy } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/button';

/** How long "Copied" stays on the button (and in the live region) after a copy. */
const COPIED_MS = 2500;

/**
 * Copies text to the clipboard. Without a clipboard (an insecure origin, a denied permission)
 * it selects `fallback`'s text instead, so it can be copied by hand.
 */
export function useCopy(): {
  copied: boolean;
  copy: (text: string, fallback: HTMLElement | null) => Promise<void>;
} {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(async (text: string, fallback: HTMLElement | null) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      const selection = globalThis.getSelection?.();
      if (fallback && selection) selection.selectAllChildren(fallback);
    }
  }, []);
  return { copied, copy };
}

/**
 * Says "Copied" to screen readers. Mounted before the text changes, so the change is
 * announced (a label swap on the focused button alone is not, reliably).
 */
export function CopiedStatus({
  copied,
  label,
  'data-testid': testId,
}: {
  copied: boolean;
  /** What is said; default "Copied". */
  label?: string | undefined;
  'data-testid'?: string;
}) {
  const { t } = useTranslation('settings');
  return (
    <span role="status" className="sr-only" {...(testId ? { 'data-testid': testId } : {})}>
      {copied ? (label ?? t('access.setup.copied')) : ''}
    </span>
  );
}

/**
 * A labelled, copy-ready line: a command or a config block (11 §9.7, ADR 0080). It wraps
 * rather than scrolls sideways, so a phone never pans and the block needs no scroll focus.
 */
export function CodeLine({
  label,
  text,
  'data-testid': testId = 'mcp-setup-line',
}: {
  label: string;
  text: string;
  'data-testid'?: string;
}) {
  const { t } = useTranslation('settings');
  const { copied, copy } = useCopy();
  const codeRef = useRef<HTMLPreElement>(null);
  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-text-secondary">{label}</span>
        <Button
          size="sm"
          variant="ghost"
          icon={Copy}
          aria-label={t('access.setup.copyNamed', { name: label })}
          onPress={() => copy(text, codeRef.current)}
        >
          {copied ? t('access.setup.copied') : t('access.setup.copy')}
        </Button>
      </div>
      <pre
        ref={codeRef}
        className="rounded-sm bg-bg-subtle px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap text-text"
      >
        {text}
      </pre>
      <CopiedStatus copied={copied} />
    </div>
  );
}

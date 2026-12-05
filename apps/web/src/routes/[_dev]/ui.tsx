import { createFileRoute, notFound } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';

// Dev builds only (WP 0.4): in production `import.meta.env.DEV` is statically false,
// so the kitchen sink import is dropped from the bundle and the route 404s. The e2e build
// (`VITE_E2E=1`, ADR 0081) keeps it: e2e runs against a build, not the dev server.
const KitchenSink =
  import.meta.env.DEV || import.meta.env.VITE_E2E === '1'
    ? lazy(() =>
        import('../../features/dev-ui/kitchen-sink').then((m) => ({ default: m.KitchenSink })),
      )
    : null;

export const Route = createFileRoute('/_dev/ui')({
  beforeLoad: () => {
    if (!KitchenSink) throw notFound();
  },
  component: DevUiRoute,
});

function DevUiRoute() {
  if (!KitchenSink) return null;
  return (
    <Suspense>
      <KitchenSink />
    </Suspense>
  );
}

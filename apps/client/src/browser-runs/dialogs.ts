import { lazyDialog } from '@adecore/ui';
import { browserRunDialog } from '@/browser-runs/picture-dialog';
import type { DialogContribution } from '@/registry/dialogs';

const BrowserRunDialog = lazyDialog(
    () => import('@/browser-runs/BrowserRunDialog'),
    'BrowserRunDialog',
    browserRunDialog.store,
    (state) => state.request !== null
);

export const BROWSER_RUN_DIALOGS: readonly DialogContribution[] = [{ id: 'browser-run-page', surface: 'dialog', component: BrowserRunDialog }];

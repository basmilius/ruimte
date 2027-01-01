import type { BrowserRunControlAction } from '@ruimte/contracts';
import i18next from 'i18next';
import { perform } from '@/action-port/perform';
import { toastFailure } from '@/state/toasts';

/* A person's press on the browsers a card shows. */
export function pressBrowserRuns(endpointId: string, sessionIds: readonly string[], action: BrowserRunControlAction): void {
    for (const sessionId of sessionIds) {
        perform('browserRun.control', { endpointId, sessionId, action }).catch((error: unknown) => toastFailure(i18next.t('browser-runs:card.failed'), error));
    }
}

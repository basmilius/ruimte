import { lazyDialog } from '@adecore/ui';
import type { BrowserControlChanged, BrowserControlTarget } from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect, useSyncExternalStore } from 'react';
import { useStore } from 'zustand';
import { BrowserControlState, type ControlPage } from '@/browser/control-state';
import { getControlPage, subscribeControlPages } from '@/browser/page-hold';
import { createDialogState } from '@/registry/dialog-state';
import type { DialogContribution } from '@/registry/dialogs';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useProject } from '@/state/project';
import { TransportError, type Transport } from '@/transport-api/transport';
import { useOptionalConnection } from '@/workspace/context';

type ControlDialogRequest =
    | { control: BrowserControlState; kind: 'overview' }
    | {
          control: BrowserControlState;
          kind: 'enable';
          stamp: number;
          target: BrowserControlTarget;
          generation: string | null;
          page: Pick<ControlPage, 'pageId' | 'route'>;
      };

export const controlDialog = createDialogState<ControlDialogRequest>();

const BrowserControlDialog = lazyDialog(
    () => import('@/browser/BrowserControlDialog'),
    'BrowserControlDialog',
    controlDialog.store,
    (state) => state.request !== null
);

export const BROWSER_CONTROL_DIALOGS: readonly DialogContribution[] = [{ id: 'browser-control', surface: 'dialog', component: BrowserControlDialog }];

const controllers = new WeakMap<Transport, BrowserControlState>();
const disconnected = new BrowserControlState(
    null,
    '',
    () => Promise.resolve(),
    () => undefined
);

export function useBrowserControl(endpointId?: string) {
    const connection = useOptionalConnection();
    const projectId = useProject((state) => (state.switching ? undefined : state.current?.projectId));
    const projectEndpoint = useProject((state) => state.currentEndpointId);
    let control = disconnected;
    if (connection && projectId && connection.endpointId === projectEndpoint && (endpointId === undefined || endpointId === projectEndpoint)) {
        const previous = controllers.get(connection.transport);
        if (previous?.projectId === projectId) {
            control = previous;
        } else {
            control = new BrowserControlState(
                connection.transport,
                projectId,
                () => connection.projects.whenOpen(),
                (id) => (connection.endpointId === LOCAL_ENDPOINT_ID ? getControlPage(id) : undefined)
            );
            controllers.set(connection.transport, control);
        }
    }
    useEffect(() => (control === disconnected ? undefined : control.retain()), [control]);
    const state = useStore(control.store);
    return { control, state, available: control !== disconnected };
}

export function useBrowserControlPage(control: BrowserControlState, id: string): ControlPage | undefined {
    return useSyncExternalStore(subscribeControlPages, () => control.page(id));
}

export function controlStatus(row: BrowserControlChanged | undefined, stopping: boolean): string {
    if (stopping || row?.status === 'revoking') {
        return i18next.t('browser:control.revoking');
    }
    switch (row?.status) {
        case 'enabled':
            return i18next.t('browser:control.allowed');
        case 'in-use':
            return row.agentName ? i18next.t('browser:control.inUseBy', { agent: row.agentName }) : i18next.t('browser:control.inUse');
        case 'unavailable':
            return i18next.t('browser:control.saved');
        default:
            return i18next.t('browser:control.off');
    }
}

export function controlFailure(error: unknown, enabled: boolean): string {
    if (error instanceof TransportError) {
        if (error.code === 'browser-control-holder' || (enabled && error.code === 'forbidden')) {
            return i18next.t('browser:control.holder');
        }
        if (error.code === 'browser-control-stale') {
            return i18next.t('browser:control.changed');
        }
    }
    return i18next.t(enabled ? 'browser:control.enableFailed' : 'browser:control.stopFailed');
}

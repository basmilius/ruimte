import { Icon, IconButton, Menu, Tooltip } from '@adecore/ui';
import type { BrowserControlTarget } from '@ruimte/contracts';
import i18next from 'i18next';
import { CircleStop, Shield, ShieldAlert } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { controlKey } from '@/browser/control-state';
import { controlDialog, controlFailure, controlStatus, useBrowserControl, useBrowserControlPage } from '@/browser/control-ui';
import { isDesktop } from '@/desktop/bridge';
import { useToasts } from '@/state/toasts';

type Target = Pick<BrowserControlTarget, 'id' | 'kind'>;
type ControlView = ReturnType<typeof useBrowserControl>;

function pendingStop(state: ControlView['state'], target: Target): boolean {
    const pending = state.pending;
    return pending === 'all' || (pending !== null && !pending.enabled && controlKey(target) === controlKey(pending.target));
}

function targetStatus(view: ControlView, target: Target, heldHere: boolean): string {
    if (!view.available) {
        return i18next.t('browser:control.unverified');
    }
    const { state } = view;
    switch (state.phase) {
        case 'legacy':
            return i18next.t('browser:control.legacy');
        case 'offline':
            return i18next.t('browser:control.offline');
        case 'loading':
            return i18next.t('browser:control.loading');
        case 'error':
            return i18next.t('browser:control.readFailed');
        case 'ready': {
            const row = state.rows.get(controlKey(target));
            const stopping = pendingStop(state, target) || row?.status === 'revoking';
            if (!isDesktop() && !row?.enabled && !stopping) {
                return i18next.t('browser:control.machineStream');
            }
            if ((row?.status === 'enabled' || row?.status === 'in-use') && !heldHere) {
                return i18next.t('browser:control.otherHolder', { status: controlStatus(row, stopping) });
            }
            return controlStatus(row, stopping);
        }
    }
}

export function BrowserControlItems({ id, kind, endpointId, isCurrent }: Target & { endpointId?: string; isCurrent?: () => boolean }) {
    const { t } = useTranslation('browser');
    const view = useBrowserControl(endpointId);
    const { control, state } = view;
    const target = { id, kind, projectId: control.projectId };
    const row = state.rows.get(controlKey(target));
    const stopping = pendingStop(state, target) || row?.status === 'revoking';
    const page = useBrowserControlPage(control, id);
    const checked = row?.enabled === true;
    const change = (enabled: boolean): void => {
        if (isCurrent?.() === false) {
            return;
        }
        const generation = row?.generation ?? null;
        if (enabled && page) {
            controlDialog.open({
                control,
                kind: 'enable',
                stamp: control.connectionStamp(),
                target,
                generation,
                page: { pageId: page.pageId, route: page.route }
            });
        } else if (!enabled) {
            stopTarget(view, target, generation);
        }
    };
    return (
        <>
            <Menu.CheckboxItem
                checked={checked}
                closeOnClick
                disabled={state.phase !== 'ready' || state.pending !== null || (!checked && (stopping || page === undefined))}
                onCheckedChange={change}
            >
                {t('control.allow')}
            </Menu.CheckboxItem>
            <Menu.Label className="max-w-64 whitespace-normal">{targetStatus(view, target, page !== undefined)}</Menu.Label>
            {!isDesktop() && state.phase === 'ready' && (checked || stopping) && (
                <Menu.Label className="max-w-64 whitespace-normal">{t('control.machineStream')}</Menu.Label>
            )}
            {isDesktop() && state.phase === 'ready' && !checked && !stopping && page === undefined && (
                <Menu.Label className="max-w-64 whitespace-normal">{t('control.holder')}</Menu.Label>
            )}
            <Menu.Label className="max-w-64 whitespace-normal">{t('control.scope')}</Menu.Label>
            {view.available && <BrowserControlOverviewItem />}
        </>
    );
}

function stopTarget({ control }: ControlView, target: BrowserControlTarget, generation: string | null): void {
    void control.set(target, generation).catch((error: unknown) => {
        useToasts.getState().show({ kind: 'error', title: controlFailure(error, false) });
        control.refresh();
    });
}

export function BrowserControlOverviewItem() {
    const { t } = useTranslation('browser');
    const { control, available } = useBrowserControl();
    return available ? (
        <Menu.Item onClick={() => controlDialog.open({ control, kind: 'overview' })}>
            <Icon icon={Shield} size={14} /> {t('control.overview')}
        </Menu.Item>
    ) : null;
}

export function BrowserControlButton({ id, kind, endpointId, focused }: Target & { endpointId: string; focused: boolean }) {
    const { t } = useTranslation('browser');
    const view = useBrowserControl(endpointId);
    const { state, control } = view;
    const page = useBrowserControlPage(control, id);
    const trigger = useRef<HTMLButtonElement>(null);
    if (!view.available) {
        return null;
    }
    const row = state.rows.get(controlKey({ id, kind }));
    const status = targetStatus(view, { id, kind }, page !== undefined);
    return (
        <>
            <Menu.Root>
                <Menu.Trigger
                    ref={trigger}
                    render={<IconButton icon={row?.enabled ? ShieldAlert : Shield} size="sm" label={t('control.toolbar', { status })} />}
                    tabIndex={focused ? 0 : -1}
                />
                <Menu.Popup>
                    <BrowserControlItems id={id} kind={kind} endpointId={endpointId} />
                </Menu.Popup>
            </Menu.Root>
            {row?.enabled && (
                <IconButton
                    icon={CircleStop}
                    size="sm"
                    label={t('control.stop')}
                    tabIndex={focused ? 0 : -1}
                    disabled={state.pending !== null}
                    onClick={() => {
                        trigger.current?.focus();
                        stopTarget(view, { id, kind, projectId: control.projectId }, row.generation);
                    }}
                />
            )}
        </>
    );
}

export function BrowserControlMark({ id, kind, endpointId }: Target & { endpointId: string }) {
    const { t } = useTranslation('browser');
    const { state } = useBrowserControl(endpointId);
    const row = state.rows.get(controlKey({ id, kind }));
    const stopping = row?.status === 'revoking' || (row?.enabled === true && pendingStop(state, { id, kind }));
    if (!row?.enabled && !stopping) {
        return null;
    }
    const label = t('control.toolbar', { status: controlStatus(row, stopping) });
    return (
        <Tooltip label={label}>
            <span className="absolute top-2 right-2 rounded-md bg-surface-raised p-1 text-text" role="img" aria-label={label}>
                <Icon icon={stopping ? CircleStop : ShieldAlert} size={16} />
            </span>
        </Tooltip>
    );
}

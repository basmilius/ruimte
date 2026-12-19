import { Button, Dialog, Icon, PromptDialog } from '@adecore/ui';
import { CircleStop, Shield } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { controlKey } from '@/browser/control-state';
import { controlDialog, controlFailure, controlStatus, useBrowserControl } from '@/browser/control-ui';
import { useDocument } from '@/state/document';
import { useViewNodes } from '@/state/view-nodes';
import { TransportError } from '@/transport-api/transport';

export function BrowserControlDialog() {
    const { t } = useTranslation('browser');
    const request = controlDialog.useRequest((value) => value);
    const { control } = useBrowserControl();
    useEffect(() => {
        if (request !== null && request.control !== control && controlDialog.get() === request) {
            controlDialog.close();
        }
    }, [control, request]);
    if (request === null || request.control !== control) {
        return null;
    }
    const close = (): void => {
        if (controlDialog.get() === request) {
            controlDialog.close();
        }
    };
    if (request.kind === 'overview') {
        return <BrowserControlOverview close={close} />;
    }
    return (
        <PromptDialog
            open
            title={t('control.allow')}
            titleIcon={Shield}
            description={t('control.warning')}
            confirmLabel={t('control.allow')}
            onOpenChange={close}
            onConfirm={async () => {
                if (controlDialog.get() !== request) {
                    return;
                }
                try {
                    if (control.connectionStamp() !== request.stamp) {
                        throw new TransportError('browser-control-stale', 'Browser control connection changed');
                    }
                    await control.set(request.target, request.generation, request.page);
                    close();
                } catch (error) {
                    control.refresh();
                    throw new Error(controlFailure(error, true));
                }
            }}
        />
    );
}

function BrowserControlOverview({ close }: { close(): void }) {
    const { t } = useTranslation('browser');
    const { control, state } = useBrowserControl();
    const [error, setError] = useState<string | null>(null);
    const views = useDocument((store) => store.views);
    const nodes = useViewNodes(
        (all, nodesOf) => all.flatMap((view) => nodesOf(view)).filter((node) => node.kind === 'browser'),
        (before, after) => before.length === after.length && before.every((node, i) => node === after[i])
    );
    const rows = [...state.rows.values()].filter((row) => row.enabled || row.status === 'revoking');
    const stop = async (target?: (typeof rows)[number]): Promise<void> => {
        setError(null);
        try {
            if (target === undefined) {
                await control.stopAll();
            } else {
                await control.set(target.target, target.generation);
            }
        } catch (failure) {
            setError(controlFailure(failure, false));
            control.refresh();
        }
    };

    return (
        <Dialog.Root open onOpenChange={close}>
            <Dialog.Popup>
                <Dialog.Title>{t('control.overview')}</Dialog.Title>
                <Dialog.Description>{t('control.overviewDescription')}</Dialog.Description>
                {state.phase === 'ready' && rows.length === 0 && <p>{t('control.empty')}</p>}
                {state.phase === 'loading' && <p role="status">{t('control.loading')}</p>}
                {state.phase === 'legacy' && <p>{t('control.legacy')}</p>}
                {state.phase === 'offline' && <p role="status">{t('control.offline')}</p>}
                {state.phase === 'error' && (
                    <div className="flex items-center justify-between gap-2">
                        <p role="alert">{t('control.readFailed')}</p>
                        <Button size="sm" onClick={() => control.refresh()}>
                            {t('common:action.retry')}
                        </Button>
                    </div>
                )}
                {error !== null && (
                    <p className="text-status-error" role="alert">
                        {error}
                    </p>
                )}
                {rows.length > 0 && (
                    <ul className="max-h-80 space-y-2 overflow-auto">
                        {rows.map((row) => {
                            const { target } = row;
                            const name =
                                target.kind === 'node'
                                    ? nodes.find((node) => node.id === target.id)?.title
                                    : views.find((view) => view.kind === 'browser' && view.id === target.id)?.name;
                            const stopping =
                                state.pending === 'all' ||
                                (state.pending !== null && !state.pending.enabled && controlKey(state.pending.target) === controlKey(target));
                            const label = name || t(target.kind === 'node' ? 'control.unnamedNode' : 'control.unnamedView');
                            return (
                                <li key={controlKey(target)} className="flex items-center justify-between gap-3">
                                    <div className="min-w-0">
                                        <div className="truncate">{label}</div>
                                        <div className="text-xs text-text-muted">{controlStatus(row, stopping)}</div>
                                    </div>
                                    <Button
                                        size="sm"
                                        disabled={state.phase !== 'ready' || state.pending !== null || !row.enabled}
                                        aria-label={t('control.stopNamed', { name: label })}
                                        onClick={() => void stop(row)}
                                    >
                                        {t('control.stop')}
                                    </Button>
                                </li>
                            );
                        })}
                    </ul>
                )}
                <Dialog.Footer>
                    <Button variant="secondary" onClick={close}>
                        {t('common:action.close')}
                    </Button>
                    <Button disabled={state.phase !== 'ready' || state.pending !== null} onClick={() => void stop()}>
                        <Icon icon={CircleStop} size={14} /> {t('control.stopAll')}
                    </Button>
                </Dialog.Footer>
            </Dialog.Popup>
        </Dialog.Root>
    );
}

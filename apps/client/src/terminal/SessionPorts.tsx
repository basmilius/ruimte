import { Icon, Pill, ScrollArea, Tooltip } from '@adecore/ui';
import type { SessionPort, SessionPortsResult } from '@ruimte/contracts';
import { CircleHelp, Unplug } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { machinePageRouteAvailable } from '@/clients/browser/owner-route';
import { isDesktop } from '@/desktop/bridge';
import { endpointKey } from '@/state/keys';
import { useServers } from '@/state/server';
import { useSessions } from '@/state/sessions';
import { useToasts } from '@/state/toasts';
import { readNodeHost } from '@/surface/nodes/node-host';
import { machineTransport } from '@/transport';
import { useMachineAnswers } from '@/transport/features';
import { windowWorkspace } from '@/workspace/window';
import { terminalLinkTarget } from '../clients/terminal/links';
import { openVerifiedSessionPort } from './open-session-port';
import { publishSessionPortControls, useSessionPortControl } from './session-port-controls';
import { SessionPortWatch } from './session-ports';

/* The machine names every port by a loopback address of its own, so one of them answers for all. */
const LOOPBACK = 'http://127.0.0.1';

// The React Compiler leaves this as written (a try with a finally), so its memo stays by hand.
export function SessionPortMonitor({ id, endpointId }: { id: string; endpointId: string }) {
    const { t } = useTranslation('canvas');
    const [result, setResult] = useState<SessionPortsResult | null>(null);
    const [opening, setOpening] = useState(false);
    const [visible, setVisible] = useState(() => !document.hidden);
    const watcher = useRef<SessionPortWatch | null>(null);
    // Read only to render again when either changes: the route below reads both itself.
    useMachineAnswers(endpointId, 'port.open');
    useServers((state) => state.byEndpoint[endpointId]?.devicesOpenLocalServers);
    const reachable = terminalLinkTarget(LOOPBACK, endpointId, isDesktop()) === 'web' || machinePageRouteAvailable(endpointId, LOOPBACK);

    useEffect(() => {
        const changed = (): void => setVisible(!document.hidden);
        document.addEventListener('visibilitychange', changed);
        return () => document.removeEventListener('visibilitychange', changed);
    }, []);

    useEffect(() => {
        if (!visible) {
            return;
        }
        const workspace = windowWorkspace();
        const key = endpointKey(endpointId, id);
        const restarts = useSessions.getState().restarts[key];
        const watch = new SessionPortWatch({
            transport: machineTransport(endpointId),
            sessionId: id,
            live: () => {
                const state = useSessions.getState();
                const row = state.byKey[key];
                return (
                    windowWorkspace() === workspace &&
                    workspace?.connection.endpointId === endpointId &&
                    state.restarts[key] === restarts &&
                    row?.attached === true &&
                    row.exited === undefined &&
                    readNodeHost(id)?.kind === 'terminal'
                );
            },
            changed: setResult
        });
        watcher.current = watch;
        void watch.poll();
        return () => {
            watch.stop();
            watcher.current = null;
        };
    }, [endpointId, id, visible]);

    const open = useCallback(
        async (port: SessionPort): Promise<void> => {
            if (!reachable || !watcher.current) {
                return;
            }
            setOpening(true);
            try {
                await watcher.current.open(port, (url, machineId) => openVerifiedSessionPort(id, url, machineId));
            } catch {
                useToasts.getState().show({ kind: 'error', title: t('terminal.ports.openFailed'), description: t('terminal.ports.retry') });
            } finally {
                setOpening(false);
            }
        },
        [id, reachable, t]
    );

    useEffect(() => {
        if (!visible || result === null || result.status === 'closed' || (result.status === 'ready' && result.ports.length === 0)) {
            return;
        }
        return publishSessionPortControls(endpointKey(endpointId, id), { result, opening, reachable, open });
    }, [endpointId, id, visible, result, opening, reachable, open]);

    return null;
}

export function SessionPorts({ id }: { id: string }) {
    const { t } = useTranslation('canvas');
    const controls = useSessionPortControl(id);
    if (controls === null) {
        return null;
    }
    const { result, opening, reachable, open } = controls;
    return (
        // On the plate of a bold header the plate keeps to half of the header, and half of that would be too little.
        <ScrollArea
            data-session-ports
            axis="x"
            className="-m-1 max-w-1/2 in-data-header-plate:mx-0 in-data-header-plate:max-w-none"
            viewportClassName="flex items-center gap-1 p-1"
        >
            {result.status === 'ready' ? (
                result.ports.map((port) => (
                    <Tooltip
                        key={`${port.pid}:${port.host}:${port.port}:${port.bindAddress ?? ''}`}
                        label={
                            reachable ? `${t('terminal.ports.open', { port: String(port.port) })}. ${t('terminal.ports.openHint')}` : t('terminal.ports.remote')
                        }
                    >
                        <Pill className="tabular-nums" mono tone="raised" disabled={!reachable || opening} onClick={() => void open(port)}>
                            <span className="sr-only">{t('terminal.ports.open', { port: String(port.port) })}</span>
                            <span aria-hidden>:{port.port}</span>
                        </Pill>
                    </Tooltip>
                ))
            ) : (
                <Tooltip label={t(result.status === 'unknown' ? 'terminal.ports.unknown' : 'terminal.ports.unavailable')}>
                    <Pill icon={<Icon icon={result.status === 'unknown' ? CircleHelp : Unplug} size={12} />}>
                        <span role="status" className="sr-only">
                            {t(result.status === 'unknown' ? 'terminal.ports.unknown' : 'terminal.ports.unavailable')}
                        </span>
                    </Pill>
                </Tooltip>
            )}
        </ScrollArea>
    );
}

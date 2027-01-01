import { TerminalView, type TerminalViewProps, type TerminalLinkBounds, type TerminalViewHandle } from '@adecore/terminal';
import { Tooltip, isApplePlatform } from '@adecore/ui';
import { keepTerminalRows, trackTerminalCwd } from '@ruimte/contracts';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { machinePageRouteAvailable } from '@/clients/browser/owner-route';
import { isDesktop } from '@/desktop/bridge';
import { useEndpointLabel } from '@/state/endpoints';
import { useServers } from '@/state/server';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import { openFileLink } from '@/surface/panels/file-links';
import { useWindow, workspaceOf } from '@/workspace/window';
import { isTerminalLinkClick, openTerminalLink, terminalLinkTarget } from '../clients/terminal/links';
import { bindTerminalFileLinks, type TerminalFileLink } from './file-links';
import { openTerminalLinkInRuimte, openTerminalLinkOnMachine } from './open-in-ruimte';
import { matchDaemonWidths } from './unicode';

type MachineTerminalProps = Omit<TerminalViewProps, 'onOpenLink' | 'onLinkHover'> & {
    endpointId: string;
    sourceId?: string;
    onFileLinkHover?: (link: TerminalFileLink | null) => void;
    /* The address under the pointer, for a menu that opens on it. */
    onUrlHover?: (url: string | null) => void;
};

type HoveredLink = { endpointId: string; sourceId?: string; bounds: TerminalLinkBounds } & ({ kind: 'url'; uri: string } | { kind: 'file'; text: string });

function sameFileHover(current: HoveredLink, next: HoveredLink & { kind: 'file' }): boolean {
    return (
        current.kind === 'file' &&
        current.text === next.text &&
        current.endpointId === next.endpointId &&
        current.sourceId === next.sourceId &&
        current.bounds.x === next.bounds.x &&
        current.bounds.y === next.bounds.y &&
        current.bounds.width === next.bounds.width &&
        current.bounds.height === next.bounds.height
    );
}

export function MachineTerminal({ endpointId, sourceId, onFileLinkHover, onUrlHover, className, ref, ...props }: MachineTerminalProps) {
    const { t } = useTranslation('canvas');
    const viewRef = useRef<TerminalViewHandle>(null);
    const [hovered, setHovered] = useState<HoveredLink | null>(null);
    /*
     * Whether a hover may be showing. React keeps every update that changed nothing queued until the
     * component renders again, and output alone never renders it, so a clear on each write piled up forever.
     */
    const mayShow = useRef(false);
    const platform = useServers((state) => state.byEndpoint[endpointId]?.platform ?? null);
    // Read at hover time, so a caller's new function never rebinds the links or loses the cwd tracked from output already on screen.
    const fileLinkHover = useRef(onFileLinkHover);
    useImperativeHandle(ref, () => viewRef.current!, []);

    useEffect(() => {
        fileLinkHover.current = onFileLinkHover;
    });

    useEffect(() => {
        const term = viewRef.current?.terminal;
        if (!term) {
            return;
        }
        matchDaemonWidths(term);
        const rows = keepTerminalRows(term);
        const cwd = trackTerminalCwd(term, platform);
        const unbind = bindTerminalFileLinks(term, cwd.at, endpointId, {
            open: (link, event) => {
                if (isTerminalLinkClick(event, isApplePlatform())) {
                    void openFileLink(null, link.ref, endpointId);
                }
            },
            hover: (link, bounds) => {
                fileLinkHover.current?.(link);

                if (!link || !bounds) {
                    if (mayShow.current) {
                        setHovered((current) => (current?.kind === 'file' ? null : current));
                    }

                    return;
                }

                mayShow.current = true;
                setHovered((current) => {
                    const next: HoveredLink = { kind: 'file', text: link.text, bounds, endpointId, sourceId };
                    return current !== null && sameFileHover(current, next) ? current : next;
                });
            }
        });
        const clear = (): void => {
            if (!mayShow.current) {
                return;
            }

            mayShow.current = false;
            setHovered(null);
        };
        const changes = [term.onScroll(clear), term.onResize(clear), term.onWriteParsed(clear)];
        term.element?.addEventListener('mouseleave', clear);
        term.element?.addEventListener('wheel', clear, { passive: true });
        return () => {
            clear();
            changes.forEach((change) => change.dispose());
            term.element?.removeEventListener('mouseleave', clear);
            term.element?.removeEventListener('wheel', clear);
            unbind();
            cwd.dispose();
            rows.dispose();
        };
    }, [endpointId, sourceId, platform]);
    const link = hovered?.endpointId === endpointId && hovered.sourceId === sourceId ? hovered : null;
    const machine = useEndpointLabel(endpointId);
    const destination = useSettings((state) => state.terminalLinkDestination);
    const workspaceEndpointId = useWindow((state) => workspaceOf(state.content)?.connection.endpointId);
    const hasProject = workspaceEndpointId === endpointId;
    const inRuimte = destination === 'ruimte' && hasProject;
    const apple = isApplePlatform();
    const remoteMessage = t('terminal.links.remoteLoopback', { machine: machine ?? t('terminal.links.thisMachine') });
    const loopbackThere = link?.kind === 'url' && terminalLinkTarget(link.uri, endpointId, isDesktop()) === 'remote-loopback';
    const onMachine = loopbackThere && hasProject && machinePageRouteAvailable(endpointId, link.uri);

    return (
        <div className={className}>
            <TerminalView
                {...props}
                ref={viewRef}
                className="absolute inset-0"
                onLinkHover={(uri, bounds) => {
                    onUrlHover?.(uri);

                    if (uri === null || bounds === null) {
                        if (mayShow.current) {
                            setHovered((current) => (current?.kind === 'url' ? null : current));
                        }

                        return;
                    }

                    mayShow.current = true;
                    setHovered({ kind: 'url', uri, bounds, endpointId, sourceId });
                }}
                onOpenLink={(uri, event) => {
                    if (isTerminalLinkClick(event, apple)) {
                        openTerminalLink(uri, endpointId, {
                            openInRuimte: inRuimte ? (url) => openTerminalLinkInRuimte(url, endpointId, sourceId) : undefined,
                            openOnMachine: (url) => openTerminalLinkOnMachine(url, endpointId, sourceId),
                            unavailable: () =>
                                useToasts.getState().show({
                                    kind: 'error',
                                    title: t('terminal.links.unavailable'),
                                    description: remoteMessage
                                })
                        });
                    }
                }}
            />
            <Tooltip
                open={link !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setHovered(null);
                    }
                }}
                anchor={link ? { getBoundingClientRect: () => DOMRect.fromRect(link.bounds) } : null}
                label={
                    <>
                        {loopbackThere && !onMachine
                            ? remoteMessage
                            : t(
                                  link?.kind === 'file'
                                      ? 'terminal.links.openFile'
                                      : inRuimte || onMachine
                                        ? 'terminal.links.openInRuimte'
                                        : 'terminal.links.open',
                                  {
                                      modifier: apple ? '⌘' : 'Ctrl'
                                  }
                              )}
                        <br />
                        <span className="text-text-muted">{link?.kind === 'file' ? link.text : link?.uri}</span>
                    </>
                }
            />
        </div>
    );
}

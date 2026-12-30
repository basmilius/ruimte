import { EDIT_SHORTCUTS, EmptyState, isApplePlatform, matchesShortcut, messageOf } from '@adecore/ui';
import { LIVE_STREAM_CONTENT_TYPE, type BrowserInput } from '@ruimte/contracts';
import i18next from 'i18next';
import { CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useEndpointId } from '@/state/current-endpoint';
import { useEndpoints } from '@/state/endpoints';
import { FramePainter } from '@/transport/live-stream';
import { followLiveStream } from '@/transport/live-stream-fetch';
import { browserClientFor } from '@/workspace/connections';
import { initialStreamUrl, useBrowserRow } from '../clients/browser/registry';
import { keyText } from './key-text';
import { countPress } from './press-count';
import { streamKeyFor, unlessWindowTakes } from './stream-keys';
import { browserStreamScaleLimit, clampBrowserStreamScale, useBrowserStreamQuality } from './stream-quality';

function modifiersOf(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
    return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
}

function buttonOf(button: number): 'left' | 'middle' | 'right' {
    return button === 1 ? 'middle' : button === 2 ? 'right' : 'left';
}

/* The left, right and middle button; the wire has no word for the side buttons of a mouse. */
function buttonsOf(buttons: number): number {
    return buttons & 7;
}

export function BrowserStream({ id, initialUrl: savedUrl, className }: { id: string; initialUrl: string; className?: string }) {
    const { t } = useTranslation('browser');
    const endpointId = useEndpointId();
    const endpoint = useEndpoints((state) => state.endpoints.find((entry) => entry.id === endpointId) ?? null);
    const row = useBrowserRow(id, (state) => state);
    const host = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const viewportSize = useRef({ width: 1, height: 1 });
    const moveFrame = useRef<number | null>(null);
    const pendingMove = useRef<BrowserInput | null>(null);
    /* The keys the page saw go down, so it hears no release of one the window took. */
    const keysDown = useRef(new Set<string>());
    const lastPress = useRef<ReturnType<typeof countPress> | null>(null);
    const initialUrl = useRef(initialStreamUrl(savedUrl, row?.url));
    const preferredScale = useBrowserStreamQuality((state) => state.scale);
    const scale = clampBrowserStreamScale(preferredScale, browserStreamScaleLimit());
    const scaleRef = useRef(scale);
    const appliedScale = useRef(scale);
    const [ready, setReady] = useState(false);
    const [imageReady, setImageReady] = useState(false);
    const [streamError, setStreamError] = useState<string | null>(null);
    const direct = endpoint?.direct === true;
    const streamId = row?.streamId ?? `browser:${id}`;
    const [framePainter] = useState(
        () =>
            new FramePainter({
                canvas,
                painted: () => {
                    setImageReady(true);
                    setStreamError(null);
                },
                failed: setStreamError,
                undrawable: () => i18next.t('browser:stream.frameFailed')
            })
    );

    useEffect(
        () => () => {
            if (moveFrame.current !== null) {
                cancelAnimationFrame(moveFrame.current);
            }
        },
        []
    );

    useEffect(() => {
        const client = browserClientFor(endpointId);
        const element = host.current;
        if (!client || !element) {
            return;
        }
        const rect = element.getBoundingClientRect();
        const width = Math.max(1, Math.round(rect.width || 800));
        const height = Math.max(1, Math.round(rect.height || 600));
        viewportSize.current = { width, height };
        let mounted = true;
        setReady(false);
        setImageReady(false);
        setStreamError(null);
        appliedScale.current = scaleRef.current;
        void client.open(id, initialUrl.current, width, height, direct ? 'events' : 'http', scaleRef.current).then(
            () => mounted && setReady(true),
            /* Uses i18next.t, not the hook's `t`, which changes identity when the language does and
               would reopen the page on every run of this effect. */
            (error) => mounted && setStreamError(messageOf(error, i18next.t('browser:stream.startFailed')))
        );
        const observer = new ResizeObserver(([entry]) => {
            if (!entry) {
                return;
            }
            const nextWidth = Math.max(1, Math.round(entry.contentRect.width));
            const nextHeight = Math.max(1, Math.round(entry.contentRect.height));
            viewportSize.current = { width: nextWidth, height: nextHeight };
            void client.resize(id, nextWidth, nextHeight, scaleRef.current);
        });
        observer.observe(element);
        return () => {
            mounted = false;
            observer.disconnect();
            void client.detach(id);
        };
    }, [direct, endpointId, id]);

    useEffect(() => {
        scaleRef.current = scale;
        if (appliedScale.current === scale) {
            return;
        }
        appliedScale.current = scale;
        const { width, height } = viewportSize.current;
        void browserClientFor(endpointId)?.resize(id, width, height, scale);
    }, [endpointId, id, scale]);

    useEffect(() => {
        if (!direct) {
            return;
        }
        return browserClientFor(endpointId)?.onFrame(id, (frame) => framePainter.push(frame));
    }, [direct, endpointId, framePainter, id]);

    useEffect(() => {
        if (!ready || direct || !endpoint) {
            return;
        }
        const controller = new AbortController();

        void followLiveStream(endpoint, streamId, controller.signal, {
            formatOf: (contentType) => (contentType.startsWith(LIVE_STREAM_CONTENT_TYPE.split(';')[0]!) ? true : null),
            onFrame: (frame) => framePainter.push(frame),
            onError: setStreamError,
            words: {
                notReady: () => i18next.t('browser:stream.notReady'),
                status: (status) => i18next.t('browser:stream.status', { status }),
                unknownFormat: () => i18next.t('browser:stream.unknownFormat'),
                stopped: () => i18next.t('browser:stream.stopped')
            }
        });
        return () => controller.abort();
    }, [direct, endpoint, framePainter, id, ready, streamId]);

    const send = (input: BrowserInput): void => browserClientFor(endpointId)?.input(id, input);
    const position = (event: { clientX: number; clientY: number }): { x: number; y: number } => {
        const rect = canvas.current!.getBoundingClientRect();
        return {
            x: ((event.clientX - rect.left) / Math.max(1, rect.width)) * viewportSize.current.width,
            y: ((event.clientY - rect.top) / Math.max(1, rect.height)) * viewportSize.current.height
        };
    };

    const pointer = (event: PointerEvent, phase: 'down' | 'up', buttons = buttonsOf(event.buttons)): BrowserInput => ({
        kind: 'pointer',
        phase,
        ...position(event),
        button: buttonOf(event.button),
        buttons,
        clickCount: lastPress.current?.count,
        modifiers: modifiersOf(event)
    });

    const sendPendingMove = (): void => {
        if (moveFrame.current !== null) {
            cancelAnimationFrame(moveFrame.current);
            moveFrame.current = null;
        }

        if (pendingMove.current !== null) {
            send(pendingMove.current);
            pendingMove.current = null;
        }
    };

    const pressInPage = (event: KeyboardEvent): void => {
        event.preventDefault();
        keysDown.current.add(event.code);

        const text = keyText(event.key);

        send({
            kind: 'key',
            phase: 'down',
            key: event.key,
            code: event.code,
            ...(text === null ? {} : { text }),
            modifiers: modifiersOf(event)
        });
    };

    const visibleError = row?.streamError ?? streamError;
    return (
        <div ref={host} className={`relative h-full overflow-hidden bg-surface-sunken ${className ?? ''}`}>
            <canvas
                ref={canvas}
                className="h-full w-full touch-none outline-none"
                aria-label={t('stream.pageLabel')}
                tabIndex={0}
                data-own-pinch=""
                onContextMenu={(event) => event.preventDefault()}
                onPointerDown={(event) => {
                    event.currentTarget.focus();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    sendPendingMove();
                    lastPress.current = countPress(lastPress.current, {
                        at: event.timeStamp,
                        x: event.clientX,
                        y: event.clientY,
                        button: event.button
                    });
                    send(pointer(event, 'down'));
                }}
                onPointerMove={(event) => {
                    pendingMove.current = {
                        kind: 'pointer',
                        phase: 'move',
                        ...position(event),
                        buttons: buttonsOf(event.buttons),
                        modifiers: modifiersOf(event)
                    };
                    moveFrame.current ??= requestAnimationFrame(sendPendingMove);
                }}
                onPointerUp={(event) => {
                    sendPendingMove();
                    send(pointer(event, 'up'));
                    event.currentTarget.releasePointerCapture(event.pointerId);
                }}
                onPointerCancel={(event) => {
                    sendPendingMove();
                    send(pointer(event, 'up', 0));
                }}
                onWheel={(event) => {
                    event.preventDefault();
                    send({ kind: 'wheel', ...position(event), deltaX: event.deltaX, deltaY: event.deltaY, modifiers: modifiersOf(event) });
                }}
                onKeyDown={(event) => {
                    const key = event.nativeEvent;
                    const takes = streamKeyFor(key, isApplePlatform());
                    keysDown.current.delete(key.code);

                    if (takes === 'window') {
                        return;
                    }

                    if (takes === 'offered') {
                        unlessWindowTakes(key, pressInPage);

                        return;
                    }

                    event.stopPropagation();

                    // Left to the browser, which answers it with the `paste` below: only that has this person's clipboard.
                    if (matchesShortcut(EDIT_SHORTCUTS.paste, key, isApplePlatform())) {
                        return;
                    }

                    pressInPage(key);
                }}
                onKeyUp={(event) => {
                    if (!keysDown.current.delete(event.code)) {
                        return;
                    }

                    event.preventDefault();
                    event.stopPropagation();
                    send({ kind: 'key', phase: 'up', key: event.key, code: event.code, modifiers: modifiersOf(event) });
                }}
                onPaste={(event) => {
                    event.preventDefault();
                    send({ kind: 'text', text: event.clipboardData.getData('text/plain') });
                }}
            />
            {!imageReady && !visibleError && <div className="absolute inset-0 grid place-items-center text-xs text-text-muted">{t('stream.starting')}</div>}
            {visibleError && (
                <div className="absolute inset-0 grid place-items-center bg-bg/90 px-6 text-center text-xs text-text-muted" role="alert">
                    <EmptyState icon={CircleAlert}>{visibleError}</EmptyState>
                </div>
            )}
        </div>
    );
}

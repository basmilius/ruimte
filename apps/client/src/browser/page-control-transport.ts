import {
    BrowserControlChangedSchema,
    BrowserControlCloseSchema,
    BrowserControlClosedSchema,
    BrowserControlCommandSchema,
    BrowserControlPortsSchema,
    type BrowserControlBinding,
    type BrowserControlHold
} from '@ruimte/contracts';
import type { DesktopBridge } from '@ruimte/desktop-bridge';
import { sameBrowserControlBinding, type BrowserControlFromDesktop } from '@ruimte/desktop-bridge/browser-control';
import { fireAndForget, orNull, type Transport } from '@/transport-api/transport';

type ControlBridge = Required<
    Pick<DesktopBridge, 'attachBrowserControl' | 'updateBrowserControlPorts' | 'stopBrowserControl' | 'sendBrowserControl' | 'onBrowserControl'>
>;

export interface ControlPage {
    identity: BrowserControlHold;
    webContentsId: number;
    current(): boolean;
}

interface BindingSession {
    binding: BrowserControlBinding;
    off: () => void;
    ready: Promise<boolean>;
    seq: number;
    lease?: ReturnType<typeof setTimeout>;
}

interface StopAttempt {
    binding: BrowserControlBinding;
    done: Promise<boolean>;
    failed: boolean;
}

const HOLDER_LEASE_MS = 6_000;

export function controlBridge(bridge: DesktopBridge | null): ControlBridge | null {
    if (
        !bridge?.attachBrowserControl ||
        !bridge.updateBrowserControlPorts ||
        !bridge.stopBrowserControl ||
        !bridge.sendBrowserControl ||
        !bridge.onBrowserControl
    ) {
        return null;
    }
    return {
        attachBrowserControl: bridge.attachBrowserControl.bind(bridge),
        updateBrowserControlPorts: bridge.updateBrowserControlPorts.bind(bridge),
        stopBrowserControl: bridge.stopBrowserControl.bind(bridge),
        sendBrowserControl: bridge.sendBrowserControl.bind(bridge),
        onBrowserControl: bridge.onBrowserControl.bind(bridge)
    };
}

export function relayPageControl(link: Transport, bridge: ControlBridge, page: ControlPage) {
    let generation: string | null = null;
    let enabled = false;
    let released = false;
    let blocked: string | null = null;
    let session: BindingSession | undefined;
    let stopping: StopAttempt | undefined;
    let failed = false;
    let closeSent: { binding: BrowserControlBinding; seq: number } | undefined;
    const { identity } = page;
    const targetMatches = ({ projectId, kind, id }: BrowserControlHold['target']): boolean =>
        projectId === identity.target.projectId && kind === identity.target.kind && id === identity.target.id;
    const matches = (binding: BrowserControlBinding): boolean =>
        targetMatches(binding.target) && binding.pageId === identity.pageId && binding.route === identity.route;
    const live = (binding: BrowserControlBinding): boolean =>
        !released &&
        !failed &&
        link.status === 'open' &&
        page.current() &&
        enabled &&
        generation === binding.generation &&
        blocked !== generation &&
        matches(binding);

    function stop(binding: BrowserControlBinding, retry = false): Promise<boolean> {
        if (stopping && sameBrowserControlBinding(stopping.binding, binding)) {
            if (retry && stopping.failed) {
                return trackStop(binding, bridge.stopBrowserControl(binding));
            }
            return stopping.done;
        }
        if (!session || !sameBrowserControlBinding(session.binding, binding)) {
            return Promise.resolve(true);
        }
        const previous = session;
        session = undefined;
        previous.off();
        clearTimeout(previous.lease);

        // A stop queued during attach also runs after attach settles, so a late attach cannot revive the guest.
        const first = orNull('Stop browser control', bridge.stopBrowserControl(binding));
        const done = previous.ready.then(async () => {
            await first;
            return bridge.stopBrowserControl(binding);
        });
        return trackStop(binding, done);
    }

    function trackStop(binding: BrowserControlBinding, result: Promise<boolean>): Promise<boolean> {
        const attempt: StopAttempt = {
            binding,
            failed: false,
            done: orNull('Stop browser control', result).then((closed) => {
                attempt.failed = closed !== true;
                failed = attempt.failed;
                if (attempt.failed && link.status === 'open') {
                    // A holder close with sequence zero reports unconfirmed desktop cleanup.
                    void fireAndForget('browser.controlClose', link.request('browser.controlClose', { binding, seq: 0 }));
                }
                return !attempt.failed;
            })
        };
        stopping = attempt;
        return attempt.done;
    }

    function stopLocal(): void {
        blocked = generation;
        if (session) {
            void stop(session.binding);
        }
    }

    function leave(binding: BrowserControlBinding, seq: number): void {
        if (!live(binding)) {
            return;
        }
        blocked = generation;
        void fireAndForget(
            'browser.controlClose',
            stop(binding).then(async (closed) => {
                if (closed && !released && link.status === 'open') {
                    closeSent = { binding, seq };
                    await link.request('browser.controlClose', closeSent);
                }
            })
        );
    }

    function fromDesktop(captured: BindingSession, event: BrowserControlFromDesktop): void {
        if (session !== captured || !live(captured.binding) || !sameBrowserControlBinding(captured.binding, event.message.binding)) {
            return;
        }
        switch (event.kind) {
            case 'reply':
                void fireAndForget('browser.controlReply', link.request('browser.controlReply', event.message));
                break;
            case 'event':
                void fireAndForget('browser.controlEvent', link.request('browser.controlEvent', event.message));
                break;
            case 'close':
                leave(event.message.binding, event.message.seq);
                break;
            case 'closed':
                break;
        }
    }

    function dispose(): void {
        if (released) {
            return;
        }
        released = true;
        stopLocal();
        for (const unsubscribe of subscriptions) {
            unsubscribe();
        }
    }

    const subscriptions = [
        link.subscribeStatus((status) => {
            if (status !== 'open') {
                dispose();
            }
        }),
        link.on('browser.controlChanged', (payload) => {
            const parsed = BrowserControlChangedSchema.safeParse(payload);
            if (!parsed.success || !targetMatches(parsed.data.target)) {
                return;
            }
            const { status, generation: next } = parsed.data;
            enabled = status === 'enabled' || status === 'in-use';
            generation = next;
            if (session && (!enabled || session.binding.generation !== generation)) {
                void stop(session.binding);
            }
        }),
        link.on('browser.controlPorts', (payload) => {
            const parsed = BrowserControlPortsSchema.safeParse(payload);
            if (!parsed.success || !live(parsed.data.binding)) {
                return;
            }
            const ports = parsed.data;
            if (!session) {
                const captured: BindingSession = {
                    binding: ports.binding,
                    off: () => {},
                    seq: ports.seq,
                    ready: Promise.resolve(false)
                };
                session = captured;
                captured.off = bridge.onBrowserControl(ports.binding, (event) => fromDesktop(captured, event));
                captured.ready = orNull('Attach browser control', bridge.attachBrowserControl({ ...ports, webContentsId: page.webContentsId })).then(
                    (accepted) => accepted === true
                );
            } else {
                if (ports.seq <= session.seq) {
                    return;
                }
                session.seq = ports.seq;
                session.ready = session.ready.then(
                    async (ready) =>
                        ready && live(ports.binding) && (await orNull('Update browser control ports', bridge.updateBrowserControlPorts(ports))) === true
                );
            }
            const captured = session;
            clearTimeout(captured.lease);
            captured.lease = setTimeout(() => leave(captured.binding, captured.seq), HOLDER_LEASE_MS);
            void captured.ready.then((ready) => {
                if (!ready && session === captured) {
                    leave(captured.binding, captured.seq);
                }
            });
        }),
        link.on('browser.controlCommand', (payload) => {
            const parsed = BrowserControlCommandSchema.safeParse(payload);
            const captured = session;
            if (!parsed.success || !captured || !live(parsed.data.binding) || parsed.data.seq <= captured.seq) {
                return;
            }
            const message = parsed.data;
            captured.seq = message.seq;
            void captured.ready.then((ready) => {
                if (!ready || session !== captured || !live(message.binding) || Date.now() >= message.deadline) {
                    return;
                }
                if (!bridge.sendBrowserControl({ kind: 'command', message })) {
                    leave(message.binding, message.seq);
                }
            });
        }),
        link.on('browser.controlClose', (payload) => {
            const parsed = BrowserControlCloseSchema.safeParse(payload);
            if (!parsed.success || !matches(parsed.data.binding)) {
                return;
            }
            const message = parsed.data;
            if (message.binding.generation === generation) {
                blocked = generation;
            }
            void fireAndForget(
                'browser.controlClosed',
                stop(message.binding, true).then(async (closed) => {
                    if (closed && !released && link.status === 'open') {
                        await link.request('browser.controlClosed', message);
                    }
                })
            );
        }),
        link.on('browser.controlClosed', (payload) => {
            const parsed = BrowserControlClosedSchema.safeParse(payload);
            if (
                parsed.success &&
                closeSent &&
                closeSent.seq === parsed.data.seq &&
                sameBrowserControlBinding(closeSent.binding, parsed.data.binding) &&
                !released &&
                link.status === 'open'
            ) {
                closeSent = undefined;
                bridge.sendBrowserControl({ kind: 'closed', message: parsed.data });
            }
        })
    ];

    return {
        stop: stopLocal,
        allows(askId: string): boolean {
            const [type, expected, deadline, nonce] = askId.split(':');
            return (
                type === 'control' &&
                !!nonce &&
                expected === generation &&
                blocked !== generation &&
                enabled &&
                !released &&
                !failed &&
                link.status === 'open' &&
                page.current() &&
                Date.now() < Number(deadline)
            );
        },
        dispose
    };
}

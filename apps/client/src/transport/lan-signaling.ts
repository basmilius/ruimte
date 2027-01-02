import { messageOf } from '@adecore/ui';
import {
    LanDoorMachineFrameSchema,
    lanDoorMessage,
    randomToken,
    signalMessage,
    signedByMachine,
    type LanDoorClientFrame,
    type LanDoorMachineFrame,
    type SignalAccess
} from '@ruimte/pulsar';
import i18next from 'i18next';
import type { ClientKey } from '@/endpoint/client-key';
import { closeQuietly, withAccess, type SignalingOpener } from './signaling';

// 24 random bytes, comfortably above the 16 the door asks for.
const NONCE_BYTES = 24;

interface LanSignalingOptions {
    url: string;
    /* The machine's key this row pinned. The door has to sign the client's nonce with it before anything else happens. */
    machineKey: string;
    /* The machine's own id, when the row knows it; a door that names another is not this machine. */
    machineId: string | null;
    key(): Promise<ClientKey | null>;
    verify(publicKey: string, message: string, signature: string): Promise<boolean>;
    /* See `withAccess`. */
    access?(key: ClientKey): Promise<SignalAccess>;
    createSocket?(url: string): WebSocket;
    nonce?(): string;
}

/*
 * The signals over the machine's door on the local network. The client opens with a nonce and says
 * nothing about itself until the door signed that nonce with the pinned key: a private address is
 * somebody else's on another network, and that somebody learns nothing of this client. From then on
 * the frames are the signed envelopes a broker relays, believed only when the pinned key signed them.
 */
export function lanSignaling(options: LanSignalingOptions): SignalingOpener {
    return (connectionId, events) => {
        const nonce = options.nonce?.() ?? randomToken(NONCE_BYTES);
        let socket: WebSocket | null = null;
        let signer: ClientKey | null = null;
        let proving = false;
        let closed = false;
        let withdrawing = 0;

        const detach = (): void => {
            if (socket) {
                closeQuietly(socket);
                socket = null;
            }
        };

        const fail = (reason: string): void => {
            if (closed) {
                return;
            }
            closed = true;
            detach();
            events.fail(reason);
        };

        const write = (frame: LanDoorClientFrame): void => {
            socket?.send(JSON.stringify(frame));
        };

        const prove = async (frame: Extract<LanDoorMachineFrame, { type: 'door' }>): Promise<void> => {
            const sameMachine = frame.publicKey === options.machineKey && (options.machineId === null || frame.machineId === options.machineId);
            if (!sameMachine || !(await options.verify(options.machineKey, lanDoorMessage(nonce, frame.machineId, frame.publicKey), frame.signature))) {
                fail(i18next.t('machines:lan.notProven'));
                return;
            }
            const key = await options.key();
            if (closed) {
                return;
            }
            if (key === null) {
                fail(i18next.t('machines:lan.noKey'));
                return;
            }
            signer = key;
            events.ready();
        };

        const accept = async (frame: Extract<LanDoorMachineFrame, { type: 'signal' }>, clientKey: string): Promise<void> => {
            if (frame.envelope.connectionId !== connectionId) {
                return;
            }
            if (!(await signedByMachine(options.verify, options.machineKey, clientKey, frame.envelope, frame.signature))) {
                fail(i18next.t('machines:lan.unsignedSignal'));
                return;
            }
            if (!closed) {
                events.signal(frame.envelope.signal);
            }
        };

        const onFrame = (raw: string): void => {
            let json: unknown;
            try {
                json = JSON.parse(raw);
            } catch {
                return;
            }
            const parsed = LanDoorMachineFrameSchema.safeParse(json);
            if (!parsed.success) {
                return;
            }
            const frame = parsed.data;
            if (frame.type === 'error') {
                fail(i18next.t('machines:lan.refused', { reason: frame.message }));
                return;
            }
            if (frame.type === 'door') {
                // Only the first proof counts; a second one on the same socket proves nothing new.
                if (proving) {
                    return;
                }
                proving = true;
                void prove(frame).catch((e: unknown) => fail(i18next.t('machines:lan.failed', { reason: messageOf(e) })));
                return;
            }
            // A signal before the proof held is not from a machine this client believes yet.
            if (signer !== null) {
                void accept(frame, signer.publicKey);
            }
        };

        try {
            socket = options.createSocket?.(options.url) ?? new WebSocket(options.url);
        } catch (e) {
            fail(i18next.t('machines:lan.failed', { reason: messageOf(e) }));
            return { send: () => undefined, close: () => undefined };
        }
        socket.onopen = () => write({ type: 'hello', nonce });
        socket.onmessage = (message) => onFrame(String(message.data));
        socket.onclose = () => fail(i18next.t('machines:lan.unreachable'));
        socket.onerror = () => {};

        return {
            send: (signal) => {
                const key = signer;
                if (key === null || closed) {
                    return;
                }
                // An offer may wait long for its statement, and nobody waits for it once the attempt is over.
                const withdraws = signal.kind === 'close';
                withdrawing += withdraws ? 1 : 0;
                void withAccess(signal, key, options.access, fail)
                    .then(async (ready) => {
                        // Once the attempt is over, only the word that it is still matters to the machine.
                        if (ready === null || (closed && ready.kind !== 'close')) {
                            return;
                        }
                        const envelope = { connectionId, signal: ready };
                        const signature = await key.sign(signalMessage(key.publicKey, options.machineKey, envelope));
                        if (!closed || ready.kind === 'close') {
                            write({ type: 'signal', from: key.publicKey, envelope, signature });
                        }
                    })
                    .catch((e: unknown) => fail(i18next.t('machines:lan.failed', { reason: messageOf(e) })))
                    .finally(() => {
                        withdrawing -= withdraws ? 1 : 0;

                        if (closed && withdrawing === 0) {
                            detach();
                        }
                    });
            },
            // Signing takes a moment, and the word that an offer is withdrawn still has to leave.
            close: () => {
                closed = true;

                if (withdrawing === 0) {
                    detach();
                }
            }
        };
    };
}

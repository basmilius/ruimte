import { withTimeout } from '@adecore/utils/async';
import type { PeerArtifactReadResult, PeerBundleReadResult } from '@ruimte/contracts';
import { BrokerPeer, brokerHostOf, signedByMachine, type IceServer, type PeerStatement, type SignalEnvelope } from '@ruimte/pulsar';
import { verifySignature } from '@ruimte/pulsar/verify-node';
import { weriftIceServers } from '../../pulsar/broker-relay.ts';
import type { PeerMachine } from './peer-machines.ts';
import { checkedReply } from './peer-reply.ts';

/* The key this machine is let in under, which it signs with and never hands out. */
export interface PeerSigner {
    publicKey(): Promise<string>;
    sign(message: string): Promise<string>;
}

/* Signals to one machine and back. Only what that machine's key signed for this one comes out of it. */
export interface SignalLine {
    send(envelope: SignalEnvelope): void;
    onSignal(listener: (envelope: SignalEnvelope) => void): void;
    /* The line refused a signal, such as the machine not being on the broker; its reason in words. */
    onRefused(listener: (reason: string) => void): void;
    iceServers: IceServer[];
    close(): void;
}

export interface PeerPiece {
    size: number;
    offset: number;
    bytes: Uint8Array;
}

type PeerPieceRequestType = 'peer.bundleRead' | 'peer.artifactRead';

export interface PeerLink {
    request<T>(type: string, payload: unknown): Promise<T>;
    /* A piece of a bundle or an Output file, asked for as a binary reply; a machine that answers in base64 JSON is read too. */
    readPiece(type: PeerPieceRequestType, payload: Record<string, unknown>): Promise<PeerPiece>;
    /* Every frame that is not the reply to a request, as the machine wrote it. */
    onFrame(listener: (raw: string) => void): () => void;
    /* Once, when nothing answers any more or the channel closed. */
    onLost(listener: () => void): void;
    close(): void;
}

interface BrokerLineOptions {
    url: string;
    signer: PeerSigner;
    /* The machine whose signals are believed. */
    machinePublicKey: string;
    timeoutMs: number;
}

/*
 * The broker as a line to one machine, signed in with the peer key in the client role. The broker only
 * carries the signals: the machine's signature on each is checked here, so a broker cannot put words in
 * its mouth.
 */
export async function openBrokerLine(options: BrokerLineOptions): Promise<SignalLine> {
    const { timeoutMs } = options;
    const publicKey = await options.signer.publicKey();
    const socket = new WebSocket(options.url);
    const listeners = new Set<(envelope: SignalEnvelope) => void>();
    const refusals = new Set<(reason: string) => void>();
    let answered = false;
    let iceId: string | null = null;
    const ready = Promise.withResolvers<void>();
    const ice = Promise.withResolvers<IceServer[]>();
    const peer = new BrokerPeer({
        role: 'client',
        publicKey,
        host: brokerHostOf(options.url),
        sign: (message) => options.signer.sign(message),
        send: (frame) => socket.send(frame),
        events: {
            // The broker reads the proof before the question, and asking this early saves a round trip.
            proved: () => {
                iceId = peer.ice();
            },
            ready: () => ready.resolve(),
            relayed: (frame) => {
                if (
                    frame.from !== options.machinePublicKey ||
                    !signedByMachine(verifySignature, options.machinePublicKey, publicKey, frame.envelope, frame.signature)
                ) {
                    return;
                }
                answered = true;
                for (const listener of listeners) {
                    listener(frame.envelope);
                }
            },
            ice: (frame) => {
                if (frame.id === iceId) {
                    ice.resolve(frame.servers);
                }
            },
            refused: (frame) => {
                // The machine has the offer, so this is about a later route, and the attempt may well open over another.
                if (answered) {
                    return;
                }
                const reason =
                    frame.type === 'error' && frame.code === 'not-connected'
                        ? 'That machine is not online'
                        : `Could not connect through your account: ${frame.type === 'error' ? frame.code : frame.type}`;
                // Before it signed this machine in, a refusal is the socket's; after, the offer's.
                ready.reject(new Error(reason));
                ice.resolve([]);
                for (const listener of refusals) {
                    listener(reason);
                }
            },
            failed: (reason) => ready.reject(new Error(reason))
        }
    });
    socket.onopen = () => peer.start();
    socket.onmessage = (message) => void peer.receive(String(message.data));
    socket.onerror = () => ready.reject(new Error('Could not connect through your account'));
    socket.onclose = () => ready.reject(new Error('The connection through your account closed'));
    try {
        await withTimeout(ready.promise, timeoutMs, 'Could not connect through your account in time');
        const iceServers = await withTimeout(ice.promise, timeoutMs, 'The broker did not name ICE servers').catch(() => []);
        return {
            send: (envelope) => void peer.relay(options.machinePublicKey, envelope),
            onSignal: (listener) => {
                listeners.add(listener);
            },
            onRefused: (listener) => {
                refusals.add(listener);
            },
            iceServers: weriftIceServers(iceServers),
            close: () => socket.close()
        };
    } catch (e) {
        socket.close();
        throw e;
    }
}

interface PeerLinkOptions {
    line: SignalLine;
    signer: PeerSigner;
    machine: Pick<PeerMachine, 'machineId' | 'publicKey'>;
    /* What the machine calls this one in its list of who has access. */
    label: string;
    /* The statement of the address book that lets this key in the first time; absent once it is known there. */
    statement: PeerStatement | null;
    timeoutMs: number;
}

/* Opens a direct channel to the machine through `line` and proves the peer key over it; rejects with what the machine said. */
export async function openPeerLink(options: PeerLinkOptions): Promise<PeerLink> {
    const { line, machine } = options;
    const publicKey = await options.signer.publicKey();
    // Local sockets never need werift; load its client only when this machine opens a remote channel.
    const { DirectClient } = await import('../../pulsar/direct-client.ts');
    const client = new DirectClient({
        iceServers: line.iceServers,
        credential: {
            kind: 'signer',
            publicKey,
            sign: (message) => options.signer.sign(message),
            daemonId: machine.machineId,
            daemonPublicKey: machine.publicKey
        },
        ...(options.statement === null ? {} : { access: { peer: options.statement, label: options.label } }),
        timeoutMs: options.timeoutMs,
        ping: {},
        signal: (envelope) => line.send(envelope)
    });
    line.onSignal((envelope) => client.receiveSignal(envelope));
    const refused = new Promise<never>((_, reject) => line.onRefused((reason) => reject(new Error(reason))));
    // A refusal that comes after the channel opened has nobody waiting for it.
    refused.catch(() => undefined);
    try {
        await Promise.race([client.open(), refused]);
    } catch (e) {
        client.close();
        throw e;
    }
    // The channel carries everything from here, so the line has nothing left to do.
    line.close();
    return {
        request: async <T>(type: string, payload: unknown): Promise<T> => checkedReply<T>(type, await client.request(type, payload)),
        readPiece: async (type, payload): Promise<PeerPiece> => {
            const answer = await client.requestPiece(type, payload);

            if (answer.kind === 'binary') {
                return { size: answer.size, offset: answer.offset, bytes: answer.bytes };
            }

            const checked = checkedReply<PeerBundleReadResult | PeerArtifactReadResult>(type, answer.result);

            return { size: checked.size, offset: checked.offset, bytes: Buffer.from(checked.data, 'base64') };
        },
        onFrame: (listener) => client.onFrame(listener),
        onLost: (listener) => {
            client.onLost(listener);
            client.onClose(listener);
        },
        close: () => client.close()
    };
}

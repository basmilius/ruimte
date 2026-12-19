import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import type { BrowserControlBinding, BrowserControlCommand, BrowserControlEvent, BrowserControlReply, BrowserControlTarget } from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import type { BrowserControl, BrowserControlRecipient } from './control.ts';

export type BrowserDriveCommand = Pick<BrowserControlCommand, 'method' | 'params'>;

export interface BrowserReservation {
    readonly binding: BrowserControlBinding;
    drive(command: BrowserDriveCommand): Promise<BrowserControlReply>;
    release(): void;
}

interface Session {
    seq: number;
    eventSeq: number;
    stop(): void;
    onEvent?: (event: BrowserControlEvent) => void;
    sending: Promise<unknown>;
    pending?: {
        requestId: string;
        seq: number;
        deadline: number;
        finish(reply?: BrowserControlReply): void;
    };
}

const COMMAND_TIMEOUT_MS = 15_000;
const PORT_REFRESH_MS = 2_000;

function unavailable(): never {
    throw new CodedError('browser-control-unavailable', 'Browser control is unavailable');
}

export class BrowserControlChannel {
    private readonly sessions = new Map<BrowserControlRecipient, Session>();

    private readonly control: BrowserControl;
    private readonly reservedPorts: () => number[];

    constructor(control: BrowserControl, reservedPorts: () => number[]) {
        this.control = control;
        this.reservedPorts = reservedPorts;
        control.receiveWith((recipient, message) => this.receive(recipient, message));
        control.onRevoked((recipient) => this.sessions.get(recipient)?.stop());
    }

    async reserve(
        target: BrowserControlTarget,
        agentName: string,
        callbacks: { expectedGeneration?: string; onEvent?: (event: BrowserControlEvent) => void; onClose?: () => void } = {}
    ): Promise<BrowserReservation> {
        const recipient = await this.control.recipient(target);
        if (
            !recipient ||
            (callbacks.expectedGeneration !== undefined && callbacks.expectedGeneration !== recipient.binding.generation) ||
            !this.control.isCurrent(recipient)
        ) {
            unavailable();
        }
        const release = this.control.acquire(recipient, agentName);
        if (!release) {
            throw new CodedError('browser-control-busy', 'This browser page is in use');
        }
        const session: Session = {
            seq: 0,
            eventSeq: 0,
            sending: Promise.resolve(),
            onEvent: callbacks.onEvent,
            stop: () => {
                if (this.sessions.get(recipient) !== session) {
                    return;
                }
                this.sessions.delete(recipient);
                clearInterval(refresh);
                session.pending?.finish();
                release();
                callbacks.onClose?.();
            }
        };
        let refreshing = false;
        const refresh = setInterval(() => {
            if (refreshing) {
                return;
            }
            refreshing = true;
            void bestEffort(
                'Refresh browser control ports',
                this.ports(recipient, session).then((sent) => {
                    if (!sent) {
                        session.stop();
                    }
                })
            ).finally(() => {
                refreshing = false;
            });
        }, PORT_REFRESH_MS);
        this.sessions.set(recipient, session);
        return { binding: recipient.binding, drive: (command) => this.drive(recipient, session, command), release: session.stop };
    }

    private send(session: Session, work: () => Promise<boolean>): Promise<boolean> {
        const sent = session.sending.then(work);
        session.sending = bestEffort('Send browser control message', sent);
        return sent;
    }

    private ports(recipient: BrowserControlRecipient, session: Session): Promise<boolean> {
        return this.send(session, () =>
            this.control.send(recipient, {
                event: 'browser.controlPorts',
                payload: { binding: recipient.binding, seq: ++session.seq, reservedPorts: this.reservedPorts() }
            })
        );
    }

    private async drive(recipient: BrowserControlRecipient, session: Session, command: BrowserDriveCommand): Promise<BrowserControlReply> {
        if (this.sessions.get(recipient) !== session || !this.control.isCurrent(recipient)) {
            unavailable();
        }
        if (session.pending) {
            throw new CodedError('browser-control-busy', 'A browser command is already pending');
        }
        const requestId = randomUUID();
        const deadline = Date.now() + COMMAND_TIMEOUT_MS;
        const result = Promise.withResolvers<BrowserControlReply | undefined>();
        const timer = setTimeout(() => session.stop(), COMMAND_TIMEOUT_MS);
        const pending = {
            requestId,
            seq: 0,
            deadline,
            finish: (reply?: BrowserControlReply) => {
                clearTimeout(timer);
                delete session.pending;
                result.resolve(reply);
            }
        };
        session.pending = pending;
        try {
            if (!(await this.ports(recipient, session)) || session.pending !== pending || this.sessions.get(recipient) !== session) {
                unavailable();
            }
            const sent = await this.send(session, () => {
                if (session.pending !== pending || this.sessions.get(recipient) !== session) {
                    return Promise.resolve(false);
                }
                const seq = ++session.seq;
                pending.seq = seq;
                return this.control.send(recipient, {
                    event: 'browser.controlCommand',
                    payload: { ...command, binding: recipient.binding, seq, deadline, requestId }
                });
            });
            if (!sent) {
                unavailable();
            }
            const reply = await result.promise;
            if (
                !reply ||
                (await this.control.recipient(recipient.binding.target)) !== recipient ||
                !this.control.isCurrent(recipient) ||
                Date.now() >= deadline
            ) {
                unavailable();
            }
            return reply;
        } catch (error) {
            session.stop();
            throw error;
        }
    }

    private receive(recipient: BrowserControlRecipient, message: BrowserControlReply | BrowserControlEvent): boolean {
        const session = this.sessions.get(recipient);
        if (!session) {
            return false;
        }
        if ('requestId' in message) {
            const pending = session.pending;
            if (!pending || pending.seq !== message.seq || pending.requestId !== message.requestId || Date.now() >= pending.deadline) {
                return false;
            }
            pending.finish(message);
        } else {
            if (message.seq <= session.eventSeq) {
                return false;
            }
            session.eventSeq = message.seq;
            session.onEvent?.(message);
        }
        return true;
    }
}

import { SIGNAL_OWNER_TTL_MS } from '@ruimte/contracts';
import { signalMessage, type SignalOfferAccess, type SignalEnvelope } from '@ruimte/pulsar';
import { verifySignature } from '@ruimte/pulsar/verify-node';
import type { StatementVerdict } from './statement.ts';

// What became of one signal: passed on, answered with a refusal, or dropped for a signature that does not hold.
type GateOutcome = 'passed' | 'refused' | 'dropped';

interface SignalGateOptions {
    /* The daemon's own key from `endpoint.json`, which every signal for this machine is signed to. */
    publicKey: string;
    isPaired(publicKey: string): Promise<boolean>;
    /* What an offer from a key the machine does not know gets for the statement it carries (`StatementGate`); without it no statement is taken. */
    admitStatement?(publicKey: string, access: SignalOfferAccess): Promise<StatementVerdict>;
    /* The WebRTC answer code, which takes a signal and a way back and knows nothing of where either goes. */
    receive(envelope: SignalEnvelope, reply: (envelope: SignalEnvelope) => void, near: boolean): void;
    /* Whether an attempt became a connection that is still open, which its client may offer another route for hours later. */
    isOpen?(connectionId: string): boolean;
    log?: Pick<Console, 'warn'>;
    now?(): number;
}

/*
 * The one check between a signal and `DirectPeers`, whichever way it came: over the broker or through
 * the door on the local network. One gate serves both, so an attempt belongs to the key that offered it
 * on every route at once. What a signal may do past this is decided on the channel by its own handshake.
 */
export class SignalGate {
    private readonly options: SignalGateOptions;
    private readonly owners = new Map<string, { publicKey: string; expiresAt: number }>();

    constructor(options: SignalGateOptions) {
        this.options = options;
    }

    /*
     * An invalid signature is dropped without an answer, so nobody gets this machine to sign a reply of
     * their choosing. A valid offer from a key the machine does not know is answered `not-paired`,
     * unless the statement it carries lets that key in first. A peer statement from a key it knows renews
     * the 30 days that machine is vouched for, and one that does not hold up leaves the key as paired as it was.
     * `near` says the signal came through the door, which changes how long an answer waits for routes and nothing else.
     */
    async accept(from: string, envelope: SignalEnvelope, signature: string, reply: (envelope: SignalEnvelope) => void, near = false): Promise<GateOutcome> {
        if (!verifySignature(from, signalMessage(from, this.options.publicKey, envelope), signature)) {
            (this.options.log ?? console).warn('Dropped a signal whose signature does not verify');
            return 'dropped';
        }
        const { signal } = envelope;
        if (await this.options.isPaired(from)) {
            if (signal.kind === 'offer' && signal.access !== undefined && 'peer' in signal.access && this.options.admitStatement) {
                await this.options.admitStatement(from, signal.access);
            }
        } else {
            if (signal.kind !== 'offer') {
                return 'refused';
            }
            const verdict = signal.access && this.options.admitStatement ? await this.options.admitStatement(from, signal.access) : 'refused';
            if (verdict !== 'admitted') {
                reply({ connectionId: envelope.connectionId, signal: { kind: 'close', reason: 'not-paired' } });
                return 'refused';
            }
        }
        const now = (this.options.now ?? Date.now)();
        for (const [connectionId, owner] of this.owners) {
            if (owner.expiresAt < now && this.options.isOpen?.(connectionId) !== true) {
                this.owners.delete(connectionId);
            }
        }
        // An attempt belongs to the key that offered it, so another client the machine let in cannot close or feed it.
        const owner = this.owners.get(envelope.connectionId);
        if (owner && owner.publicKey !== from) {
            return 'refused';
        }
        if (!owner && signal.kind === 'offer') {
            this.owners.set(envelope.connectionId, { publicKey: from, expiresAt: now + SIGNAL_OWNER_TTL_MS });
        }
        this.options.receive(envelope, reply, near);
        return 'passed';
    }
}

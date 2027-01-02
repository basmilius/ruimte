import {
    acceptedFrame,
    challengeFrame,
    DIRECT_COMPRESSION_OFFERED,
    parseProofFrame,
    PROTOCOL_VERSION,
    refusedFrame,
    type AuthChallengeResult,
    type AuthTicketPayload,
    type AuthTicketResult
} from '@ruimte/contracts';
import { localChannelProof } from '@ruimte/pulsar';
import type { ChannelGrant } from '../auth/handshake.ts';
import { sameSecret } from '../auth/local-secret.ts';
import { errorText } from '../error-text.ts';
import type { ClientAccess } from '../wire.ts';
import { AUTHENTICATED_FRAME_CHARS, UNAUTHENTICATED_FRAME_CHARS, type DirectChannel } from './data-channel.ts';

// Two round trips over a slow link fit easily; a peer that says nothing for this long is closed.
const CHANNEL_AUTH_TIMEOUT_MS = 15_000;

// Long enough for the refusal to leave before the channel does, which a close straight after the send does not wait for.
const REFUSAL_LINGER_MS = 250;

interface ChannelAuthOptions {
    channel: DirectChannel;
    // What `channelBinding` makes of the offer and the answer this channel was opened with.
    binding: string;
    handshake: {
        challenge(binding: string | null): AuthChallengeResult;
        redeemChannel(payload: AuthTicketPayload, binding: string | null): Promise<ChannelGrant | null>;
        spend(challenge: string, binding: string | null): boolean;
    };
    daemonId: string;
    localSecret: string;
    reachability: ClientAccess['reachability'];
    timeoutMs?: number;
}

/*
 * The HTTP handshake, run as the first frames of a channel. The daemon speaks first with a challenge
 * it signed over the channel's binding; the client answers with a key signature or the local secret's
 * proof over the same binding; the daemon answers with its verdict. Nothing the client sends before
 * that verdict reaches the dispatcher, and a channel that is refused is closed. One frame behind the
 * proof is kept unread (`DIRECT_EARLY_FRAME`), for whoever reads the channel once it is let in.
 *
 * Answers the access the channel gets, or null when it gets none.
 */
export function authenticateChannel(options: ChannelAuthOptions): Promise<ClientAccess | null> {
    return new Promise((resolve) => {
        const { channel, binding, handshake } = options;
        const issued = handshake.challenge(binding);
        let early: string | null = null;
        let settled = false;

        const settle = (access: ClientAccess | null): void => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            // A channel that ends without a proof takes its challenge along, so the pool never outgrows the open attempts.
            handshake.spend(issued.challenge, binding);
            resolve(access);
        };

        const refuse = (reason: string, extra?: { protocol?: number; code?: string }): void => {
            if (settled) {
                return;
            }
            channel.receiveWith(() => undefined, UNAUTHENTICATED_FRAME_CHARS);
            channel.send(JSON.stringify(refusedFrame(reason, extra)));
            settle(null);
            setTimeout(() => channel.close(4003, reason), REFUSAL_LINGER_MS);
        };

        const timer = setTimeout(() => refuse('The handshake took too long'), options.timeoutMs ?? CHANNEL_AUTH_TIMEOUT_MS);
        channel.onClose(() => settle(null));

        const verify = async (raw: string): Promise<void> => {
            let json: unknown;
            try {
                json = JSON.parse(raw);
            } catch {
                refuse('Expected a proof');
                return;
            }
            const proof = parseProofFrame(json);
            if (proof === null || proof.challenge !== issued.challenge) {
                refuse('Expected a proof');
                return;
            }
            if (proof.protocol !== undefined && proof.protocol !== PROTOCOL_VERSION) {
                refuse('This machine and this client run different versions of Ruimte', { protocol: PROTOCOL_VERSION });
                return;
            }
            if (proof.type === 'direct.key') {
                const grant = await handshake.redeemChannel({ publicKey: proof.publicKey, challenge: proof.challenge, signature: proof.signature }, binding);
                if (grant === null) {
                    refuse('This machine does not know this device. Sign in to the account it is on to be let in again.', {
                        code: 'not-paired'
                    });
                    return;
                }
                accept(
                    { reachability: options.reachability, sessionId: grant.sessionId, ...(grant.peer === null ? {} : { peer: grant.peer }) },
                    grant.ticket,
                    proof.compression
                );
                return;
            }
            const expected = await localChannelProof(options.localSecret, options.daemonId, proof.challenge, binding);
            if (!handshake.spend(proof.challenge, binding) || !sameSecret(proof.proof, expected)) {
                refuse('That is not the secret of this machine');
                return;
            }
            accept({ reachability: options.reachability, sessionId: null }, null, proof.compression);
        };

        const accept = (access: ClientAccess, ticket: AuthTicketResult | null, compression: string | undefined): void => {
            if (settled) {
                return;
            }
            channel.send(JSON.stringify(acceptedFrame(ticket)));
            // The verdict itself goes as text, so a client reads it whatever it chose.
            const chosen = DIRECT_COMPRESSION_OFFERED.find((offered) => offered === compression);

            if (chosen !== undefined) {
                channel.deflate(chosen);
            }

            channel.holdFrames(early === null ? [] : [early], AUTHENTICATED_FRAME_CHARS);
            settle(access);
        };

        // One proof per channel: of whatever follows it before the verdict, one frame is kept and the rest is dropped.
        channel.receiveWith((raw) => {
            channel.receiveWith((frame) => {
                early ??= frame;
            }, UNAUTHENTICATED_FRAME_CHARS);
            void verify(raw).catch((e) => {
                console.error('Checking a direct channel proof failed:', errorText(e));
                refuse('The machine could not check the proof');
            });
        }, UNAUTHENTICATED_FRAME_CHARS);
        channel.send(JSON.stringify(challengeFrame(issued)));
    });
}

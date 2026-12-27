import { classes, makeIntegrityKey, Message, methods, parseMessage, type Address } from 'werift';

const USERNAME = 'user';
const PASSWORD = 'pass';
const REALM = 'ruimte';

export const FAKE_TURN_LOGIN = { username: USERNAME, credential: PASSWORD };

/* What a TURN server says to each request, without a socket, and which signed allocations and refreshes it took. */
export class FakeTurn {
    /* `allocate` and `refresh <lifetime>`, in the order they were granted. */
    readonly granted: string[] = [];
    /* Every refresh that came in, granted or not. */
    refreshes = 0;
    silent = false;
    private readonly relayed: Address;
    private nonce = 'n1';

    constructor(relayed: Address) {
        this.relayed = relayed;
    }

    /* The next request on the old nonce is refused with a 438. */
    renewNonce(): void {
        this.nonce += '1';
    }

    answer(bytes: Buffer, from: Address): Buffer | null {
        const request = parseMessage(bytes);

        if (this.silent || !request || request.messageClass !== classes.REQUEST) {
            return null;
        }

        // ICE connectivity checks can reach this loopback address too. Only TURN uses the allocation nonce.
        if (request.messageMethod !== methods.ALLOCATE && request.messageMethod !== methods.REFRESH) {
            return null;
        }

        if (request.messageMethod === methods.REFRESH) {
            this.refreshes += 1;
        }

        if (!request.attributesKeys.includes('MESSAGE-INTEGRITY')) {
            return this.challenge(request, 401);
        }

        if (request.getAttributeValue('NONCE').toString() !== this.nonce) {
            return this.challenge(request, 438);
        }

        const key = makeIntegrityKey(USERNAME, REALM, PASSWORD);

        if (!parseMessage(bytes, key)) {
            return this.challenge(request, 401);
        }

        const reply = new Message(request.messageMethod, classes.RESPONSE, request.transactionId);

        if (request.messageMethod === methods.ALLOCATE) {
            this.granted.push('allocate');
            reply.setAttribute('XOR-RELAYED-ADDRESS', this.relayed).setAttribute('XOR-MAPPED-ADDRESS', from).setAttribute('LIFETIME', 600);
        } else if (request.messageMethod === methods.REFRESH) {
            const lifetime = request.getAttributeValue('LIFETIME');
            this.granted.push(`refresh ${lifetime}`);
            reply.setAttribute('LIFETIME', lifetime);
        }

        return reply.addMessageIntegrity(key).bytes;
    }

    private challenge(request: Message, code: number): Buffer {
        return new Message(request.messageMethod, classes.ERROR, request.transactionId)
            .setAttribute('ERROR-CODE', [code, 'Refused'])
            .setAttribute('REALM', REALM)
            .setAttribute('NONCE', Buffer.from(this.nonce)).bytes;
    }
}

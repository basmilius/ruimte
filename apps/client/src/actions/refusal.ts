import { ActionRefusal } from '@ruimte/actions';
import { TransportError, type Transport } from '@/transport-api/transport';

export type Requester = Pick<Transport, 'request'>;

/* The daemon's refusal keeps its code, so a caller can still tell a diverged branch from a failure. */
export function asRefusal(error: unknown): unknown {
    return error instanceof TransportError ? new ActionRefusal(error.code, error.message) : error;
}

export function connectedTo<Link extends Requester>(transport: Link | null): Link {
    if (transport === null) {
        throw new ActionRefusal('no-machine', "This project's machine is not connected.");
    }
    return transport;
}

export async function refusing<Result>(answer: Promise<Result>): Promise<Result> {
    try {
        return await answer;
    } catch (error: unknown) {
        throw asRefusal(error);
    }
}

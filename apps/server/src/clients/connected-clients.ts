import { WatchedSinks } from '@adecore/agents/host';
import { LEAN_CHATS_FEATURE, TOLERANT_WIRE_FEATURE, type ConnectedClient, type EndpointInfoPayload } from '@ruimte/contracts';
import { isOwner } from '../auth/access.ts';
import type { ClientAccess, SessionEvent } from '../wire.ts';

type ClientDetails = Pick<ConnectedClient, 'client' | 'version' | 'os' | 'osVersion' | 'device'>;

interface Entry {
    access: ClientAccess;
    connectedAt: number;
    details: ClientDetails;
    features: readonly string[];
    logged: boolean;
}

function accessOf(access: ClientAccess): string {
    if (access.peer !== undefined) {
        return 'machine';
    }

    return access.sessionId === null ? 'local' : 'account';
}

/*
 * The channels open on this machine now and what each client told of itself, in memory only. What a
 * client says is shown, and grants nothing: no check or limit reads it, and only `readsNewerWire` and
 * `readsLeanChats` say what a client can read. Who may get in is `auth.sessions`.
 */
export class ConnectedClients extends WatchedSinks<SessionEvent> {
    private readonly entries = new Map<string, Entry>();
    private readonly ownersOnly = new WeakSet<SessionEvent>();
    private readonly now: () => number;
    private readonly log: Pick<Console, 'log'>;

    constructor(now: () => number, log: Pick<Console, 'log'> = console) {
        super();
        this.now = now;
        this.log = log;
    }

    opened(clientId: string, access: ClientAccess): void {
        this.entries.set(clientId, { access, connectedAt: this.now(), details: {}, features: [], logged: false });
        this.changed();
    }

    closed(clientId: string): void {
        if (this.entries.delete(clientId)) {
            this.changed();
        }
    }

    /* Only an `endpoint.info` that names its client tells of it, so the later one with `{}` wipes nothing. */
    announce(clientId: string, payload: EndpointInfoPayload): void {
        const entry = this.entries.get(clientId);

        if (entry === undefined || payload.client === undefined) {
            return;
        }

        entry.details = {
            client: payload.client,
            version: payload.clientVersion,
            os: payload.clientOs,
            osVersion: payload.clientOsVersion,
            device: payload.clientDevice
        };
        entry.features = payload.clientFeatures ?? [];

        if (!entry.logged && entry.access.sessionId !== null) {
            entry.logged = true;
            this.log.log(introduction(payload));
        }

        this.changed();
    }

    /*
     * Whether this client keeps what a newer wire added in its place instead of refusing the reply or event, the one
     * answer to that for every sender. A client that claims it falsely only breaks its own reading. A peer reads every
     * answer with the request's own schema (`peer/giver/peer-reply.ts`), whatever it reported.
     */
    readsNewerWire(clientId: string): boolean {
        return this.claims(clientId, TOLERANT_WIRE_FEATURE);
    }

    /* Whether this client asks for the rest of an output or a diff it got the beginning of, and for the commands of a chat it opens. */
    readsLeanChats(clientId: string): boolean {
        return this.claims(clientId, LEAN_CHATS_FEATURE);
    }

    list(currentClientId: string, labelOf: (sessionId: string) => string | undefined): ConnectedClient[] {
        return [...this.entries].map(([id, { access, connectedAt, details }]) => {
            const label = access.sessionId === null ? undefined : labelOf(access.sessionId);

            return {
                id,
                access: accessOf(access),
                ...(label === undefined ? {} : { label }),
                ...(access.peer === undefined ? {} : { machineId: access.peer.machineId }),
                ...withoutAbsent(details),
                reachability: access.reachability,
                connectedAt,
                current: id === currentClientId
            };
        });
    }

    changed(): void {
        this.emit({ event: 'client.changed', payload: {} });
    }

    private claims(clientId: string, feature: string): boolean {
        const entry = this.entries.get(clientId);

        return entry !== undefined && entry.access.peer === undefined && entry.features.includes(feature);
    }

    /* External MCP clients are on the owner's list only, so a change among them reaches only the owner's watches. */
    externalChanged(): void {
        const event: SessionEvent = { event: 'client.changed', payload: {} };

        this.ownersOnly.add(event);
        this.emit(event);
    }

    override subscribe(clientId: string, sink: (event: SessionEvent) => void): () => void {
        return super.subscribe(clientId, (event) => {
            if (this.ownersOnly.has(event) && !isOwner(this.entries.get(clientId)?.access)) {
                return;
            }

            sink(event);
        });
    }
}

/* The line that tells an opened app from a refreshed widget in the log. The words are the client's own, so only plain characters get in. */
function introduction({ client, clientVersion, clientOs, clientOsVersion, clientDevice, clientInBackground }: EndpointInfoPayload): string {
    const words = [client, clientVersion, 'on', clientDevice, clientOs, clientOsVersion]
        .filter((word) => word !== undefined)
        .map((word) => word.replaceAll(/[^\w.+-]/g, ''));

    return `Client connected: ${words.join(' ')}${clientInBackground === true ? ', from the background' : ''}`;
}

function withoutAbsent(details: ClientDetails): ClientDetails {
    return Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined));
}

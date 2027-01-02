import { isIP } from 'node:net';
import { SOCKS_REPLY, type SocksRequest } from '../visuals/socks-proxy.ts';

/* Why an address stayed closed: a port of Ruimte itself, or a public one the person said no to or never answered for. */
export type AddressRefusal = 'ruimte' | 'declined' | 'unanswered';

type AddressKind = 'local' | 'public' | 'ruimte' | 'unknown';

/* What a browser asks before anything leaves it. */
export interface NetworkGate {
    /* Every public address is open now, so a request needs no holding. */
    readonly open: boolean;
    /* The ports of this machine no page reaches, for a browser that connects to loopback past the proxy. */
    readonly closedPorts: readonly number[];
    /* Why a page never got to an address, for the error of its load; null when the gate had no part in it. */
    refusal(url: string): AddressRefusal | null;
    /* Holds a request until it may go on, which is null, or may not. */
    request(url: string): Promise<AddressRefusal | null>;
    /* Where a connection may go, checked on the addresses it is then made to. Never holds. */
    connect(request: SocksRequest): Promise<{ addresses: string[] } | { reply: number }>;
}

interface AddressGateDeps {
    resolve(host: string): Promise<string[]>;
    isLocal(address: string): boolean;
    /* The ports Ruimte listens on now. */
    deniedPorts(): readonly number[];
    /* The agent runs in Full access, read at every request since a person changes it while a page is open. */
    fullAccess(): boolean;
    /* Asks the person; calls `answered` once they did. */
    ask(host: string): void;
}

type Answer = 'none' | 'yes' | 'no';

const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443, 'ws:': 80, 'wss:': 443 };

/*
 * Where a browser goes by itself, which no person should be asked about. A page that wants one of these is held as a
 * request first, and that asks.
 */
const BROWSER_OWN = /(^|\.)(google|googleapis|gstatic|microsoft|bing|msn|brave)\.com$/;

function bareHost(hostname: string): string {
    return hostname
        .replace(/^\[|\]$/g, '')
        .replace(/\.$/, '')
        .toLowerCase();
}

/*
 * Which addresses the pages of one session reach. This machine and its network are free. The first
 * public address asks the person, once: the answer holds for the session, whether a step, a link, a
 * redirect or a script led there. A port Ruimte listens on is refused whatever was answered.
 *
 * The browser holds its requests here while the card is up, which is what lets a yes go on with the
 * load. `connect` is the guard behind it: every connection passes it with the addresses the name
 * really has, so what the browser did not hold, such as a socket, still reaches nothing public.
 */
export class AddressGate implements NetworkGate {
    private readonly deps: AddressGateDeps;
    private answer: Answer = 'none';
    private waiting: Array<(refusal: AddressRefusal | null) => void> = [];
    private readonly refusedPorts = new Set<string>();
    private retired = false;

    constructor(deps: AddressGateDeps) {
        this.deps = deps;
    }

    get open(): boolean {
        return this.answer === 'yes' || this.deps.fullAccess();
    }

    get closedPorts(): readonly number[] {
        return this.deps.deniedPorts();
    }

    /* A request waits for the person. */
    get asking(): boolean {
        return this.waiting.length > 0;
    }

    get declined(): boolean {
        return this.answer === 'no' && !this.deps.fullAccess();
    }

    refusal(url: string): AddressRefusal | null {
        const parsed = URL.parse(url);
        if (parsed === null) {
            return null;
        }
        const port = parsed.port === '' ? (DEFAULT_PORTS[parsed.protocol] ?? 0) : Number(parsed.port);
        if (this.refusedPorts.has(`${bareHost(parsed.hostname)}:${port}`)) {
            return 'ruimte';
        }
        return this.open ? null : this.answer === 'no' ? 'declined' : 'unanswered';
    }

    async request(url: string): Promise<AddressRefusal | null> {
        const parsed = URL.parse(url);
        if (parsed === null || !Object.hasOwn(DEFAULT_PORTS, parsed.protocol)) {
            // A `data:` or `blob:` address reaches no network.
            return null;
        }
        const port = parsed.port === '' ? DEFAULT_PORTS[parsed.protocol]! : Number(parsed.port);
        const { kind } = await this.kindOf(bareHost(parsed.hostname), port);
        if (kind === 'ruimte') {
            return 'ruimte';
        }
        // A name that does not resolve goes on to fail in the browser, in the browser's own words.
        if (kind !== 'public' || this.open) {
            return null;
        }
        if (this.answer === 'no') {
            return 'declined';
        }
        if (this.retired) {
            return 'unanswered';
        }
        return new Promise<AddressRefusal | null>((settle) => {
            this.waiting.push(settle);
            this.deps.ask(parsed.host);
        });
    }

    async connect({ host, port }: SocksRequest): Promise<{ addresses: string[] } | { reply: number }> {
        const { kind, addresses } = await this.kindOf(bareHost(host), port);
        if (kind === 'unknown') {
            return { reply: SOCKS_REPLY.hostUnreachable };
        }
        if (kind === 'ruimte') {
            return { reply: SOCKS_REPLY.notAllowed };
        }
        if (kind === 'public' && !this.open) {
            if (this.answer === 'none' && !this.retired && !BROWSER_OWN.test(bareHost(host))) {
                this.deps.ask(port === 443 || port === 80 ? host : `${host}:${port}`);
            }
            return { reply: SOCKS_REPLY.notAllowed };
        }
        return { addresses };
    }

    /* The person answered: every held request goes on or fails. */
    answered(allowed: boolean): void {
        this.answer = allowed ? 'yes' : 'no';
        this.release(allowed ? null : 'declined');
    }

    /* The card went without an answer, so what waited fails and the next public address asks again. */
    lapsed(): void {
        this.release('unanswered');
    }

    /* The session is over: a lookup that ends after it asks nobody. */
    retire(): void {
        this.retired = true;
        this.release('unanswered');
    }

    /* The agent went to Full access while a card stood, so nothing waits for it any more. */
    recheck(): void {
        if (this.open) {
            this.release(null);
        }
    }

    private release(refusal: AddressRefusal | null): void {
        for (const settle of this.waiting.splice(0)) {
            settle(refusal);
        }
    }

    /* A name counts as public as soon as one of its addresses is, and as Ruimte's own as soon as one is local on such a port. */
    private async kindOf(host: string, port: number): Promise<{ kind: AddressKind; addresses: string[] }> {
        const addresses = await this.addressesOf(host);
        if (addresses.length === 0) {
            return { kind: 'unknown', addresses };
        }
        const local = addresses.filter((address) => this.deps.isLocal(address));
        if (local.length > 0 && this.deps.deniedPorts().includes(port)) {
            this.refusedPorts.add(`${host}:${port}`);
            return { kind: 'ruimte', addresses };
        }
        return { kind: local.length === addresses.length ? 'local' : 'public', addresses };
    }

    private async addressesOf(host: string): Promise<string[]> {
        if (isIP(host) !== 0) {
            return [host];
        }
        // Every name under `localhost` is this machine (RFC 6761), which not every resolver knows.
        if (host === 'localhost' || host.endsWith('.localhost')) {
            return ['127.0.0.1', '::1'];
        }
        try {
            return await this.deps.resolve(host);
        } catch {
            return [];
        }
    }
}

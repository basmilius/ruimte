import { reservedPorts } from '../ports/reserved-ports.ts';
import { serveSocks, SOCKS_REPLY } from '../visuals/socks-proxy.ts';
import type { AddressRefusal, NetworkGate } from './address-gate.ts';
import { StepProblem } from './page-driver.ts';

const REFUSED_LOAD = {
    ruimte: ['ruimte-port', 'Ruimte listens on that port, and an agent browser never opens it'],
    declined: ['declined', 'The person said no to public addresses for this session'],
    unanswered: ['declined', 'The person did not let this session reach public addresses']
} as const satisfies Record<AddressRefusal, readonly [string, string]>;

/* Why a load was refused, in the words of the agent. */
export function refusedLoad(refused: AddressRefusal): StepProblem {
    const [code, message] = REFUSED_LOAD[refused];
    return new StepProblem(code, message);
}

export interface SessionProxies {
    /* Where the pages connect through the session's gate. */
    pages: number;
    /* Where the browser itself connects, which refuses everything: it looks for updates and more, which no agent asked for and no person should be asked about. */
    own: number;
    release(): void;
}

/* One proxy, on a port of loopback no page reaches either. */
export async function openProxy(connect: NetworkGate['connect']): Promise<{ port: number; release(): void }> {
    const proxy = await serveSocks(connect, () => undefined);
    const unreserve = reservedPorts.reserve(proxy.port);
    return {
        port: proxy.port,
        release: () => {
            proxy.close();
            unreserve();
        }
    };
}

export async function openProxies(network: NetworkGate): Promise<SessionProxies> {
    const pages = await openProxy((request) => network.connect(request));
    const own = await openProxy(async () => ({ reply: SOCKS_REPLY.notAllowed }));
    return {
        pages: pages.port,
        own: own.port,
        release: () => {
            pages.release();
            own.release();
        }
    };
}

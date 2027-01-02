import type { CandidatePairState, RTCPeerConnection } from 'werift';

// The enum itself would load werift with the module; a test holds this against it.
export const IN_PROGRESS: CandidatePairState = 2;

interface Check {
    readonly awaitable: Promise<unknown>;
    resolve(): void;
}

interface Route {
    readonly state: CandidatePairState;
    readonly requestsReceived: number;
    handle?: Check;
}

/* What this reads and drives of werift's ICE agent, private there. */
interface IceAgent {
    readonly checkList: readonly Route[];
    checkIncoming(...request: unknown[]): void;
    checkStart(route: Route): Check;
}

/* Another shape after an update of werift leaves the checks to werift. */
function iceAgentOf(peer: RTCPeerConnection): IceAgent | null {
    const agent = peer.iceTransports?.[0]?.connection as unknown as Partial<IceAgent> | undefined;

    if (!Array.isArray(agent?.checkList) || typeof agent.checkIncoming !== 'function' || typeof agent.checkStart !== 'function') {
        return null;
    }

    return agent as IceAgent;
}

/* The check under way goes on beside the new one, since its answer may be on its way. The first to end stops the other. */
function checkAgain(agent: IceAgent, route: Route): void {
    const first = route.handle;
    const second = agent.checkStart(route);
    route.handle = second;

    const stopBoth = (): void => {
        first?.resolve();
        second.resolve();
    };

    void Promise.race([first?.awaitable ?? second.awaitable, second.awaitable]).then(stopBoth, stopBoth);
}

/*
 * Checks a route again as soon as the other end is first heard on it while this end's own check is still unanswered.
 * That check often left before the relay or firewall at the other end let it in, and werift repeats it only after
 * 500 ms, where RFC 8445 (7.3.1.4) asks for a new one right away. Set it before the checks start.
 */
export function checkWhenHeard(peer: RTCPeerConnection): void {
    const agent = iceAgentOf(peer);

    if (agent === null) {
        return;
    }

    const receive = agent.checkIncoming.bind(agent);

    agent.checkIncoming = (...request) => {
        const unheard = agent.checkList.filter((route) => route.state === IN_PROGRESS && route.requestsReceived === 0);
        receive(...request);

        for (const route of unheard) {
            if (route.requestsReceived > 0 && route.state === IN_PROGRESS) {
                checkAgain(agent, route);
            }
        }
    };
}

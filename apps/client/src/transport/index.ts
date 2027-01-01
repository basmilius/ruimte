import { verifySignature } from '@ruimte/pulsar/verify-web';
import { clientKey, type ClientKey } from '@/endpoint/client-key';
import { socketAddressFor } from '@/endpoint/handshake';
import { machineAccess } from '@/pulsar/statements';
import { LOCAL_ENDPOINT_ID, brokerRouteOf, endpointById, useEndpoints, type Endpoint } from '@/state/endpoints';
import { hasLocalMachine } from '@/state/local-machine';
import { iceServersFrom, useSettings } from '@/state/settings';
import { IS_STATION } from '@/station';
import type { LinkKind, MachineKind } from '@/telemetry/events';
import { linkMetrics, linkPathOf } from '@/telemetry/metrics';
import { recordPageMetric, reportConnectionProblem } from '@/telemetry/report';
import { rememberTicket } from '@/transport-api/credentials';
import type { Transport } from '../transport-api/transport';
import { ActiveTransport } from './active-transport';
import { brokerSignaling, brokerSockets } from './broker-signaling';
import { directProof } from './direct-auth';
import { DormantTransport } from './dormant-transport';
import { lanSignaling } from './lan-signaling';
import { LinkTransport, RECONNECT_AWAY_MAX_MS, RECONNECT_QUICK_MAX_MS, type LinkOpener } from './link-transport';
import { bothMeters, linkUsage, localUsage } from './local-usage';
import { MachineTransports } from './machine-transport';
import { TransportPool } from './pool';
import { lanDoorUrls, lanSkips, routedLink } from './route-race';
import type { SignalingOpener } from './signaling';
import { webRtcLink, type WebRtcLinkOptions } from './webrtc-link';
import { socketLink } from './websocket-transport';

export type { ConnectionState, Transport, TransportStatus } from '../transport-api/transport';
export { TransportError } from '../transport-api/transport';

/* What a direct connection to a row needs whatever carries its signals. */
function directOptions(endpointId: string): Omit<WebRtcLinkOptions, 'signaling'> {
    return {
        iceServers: iceServersFrom(useSettings.getState().directStunServers),
        prove: (challenge, binding) => directProof(endpointId, challenge, binding),
        accepted: (ticket) => {
            if (ticket !== null) {
                rememberTicket(endpointId, ticket);
            }
            useEndpoints.getState().settleStatement(endpointId);
        },
        // The next attempt carries a statement again, which is how a client comes back once the machine forgot it.
        unknownKey: () => useEndpoints.getState().requireStatement(endpointId)
    };
}

/*
 * How the signals to a machine of the account may travel: its doors on the local network, which the
 * row learned from `endpoint.info`, and the broker it announces itself to.
 */
function routesOf(endpoint: Endpoint): { lan: SignalingOpener[]; broker: SignalingOpener | null } {
    const machineKey = endpoint.daemonPublicKey;
    if (machineKey === null) {
        return { lan: [], broker: null };
    }
    // A machine opened from the account list does not know this key until an offer carries a statement it takes.
    const access = endpoint.needsStatement === true ? { access: (key: ClientKey) => machineAccess(endpoint.id, key) } : {};
    const route = brokerRouteOf(endpoint);
    return {
        lan: lanDoorUrls(endpoint.lan, IS_STATION).map((url) =>
            lanSignaling({ url, machineKey, machineId: endpoint.daemonId, key: clientKey, verify: verifySignature, ...access })
        ),
        broker: route ? brokerSignaling({ brokerUrl: route.brokerUrl, machineKey, key: clientKey, verify: verifySignature, ...access }) : null
    };
}

/*
 * Which link a machine's next connection opens. The row of this machine opens a WebSocket on its own
 * address, or a DataChannel signaled over that socket when Direct is on. Every other machine is
 * reached over a DataChannel whose signals race between its doors on the local network and the
 * broker. Decided per attempt rather than per transport, so a change of route reconnects the
 * transport every session and chat client is already built on instead of replacing it.
 */
function linkFor(endpointId: string): LinkOpener {
    const gathering = { full: false };

    return (url, events) => {
        const endpoint = endpointById(endpointId);
        if (!endpoint || (endpoint.id === LOCAL_ENDPOINT_ID && endpoint.direct !== true)) {
            return socketLink(url, events);
        }
        const options = { ...directOptions(endpointId), gathering };
        if (endpoint.id === LOCAL_ENDPOINT_ID) {
            return webRtcLink(options)(url, events);
        }
        const { lan, broker } = routesOf(endpoint);
        return routedLink({
            machineId: endpoint.daemonId ?? endpoint.id,
            lan,
            broker,
            skips: lanSkips,
            link: (signaling) => webRtcLink({ ...options, signaling: () => signaling })
        })(url, events);
    };
}

/* What the ways to a machine remember of the network they were tried on, which says nothing about the next one. */
export function forgetNetwork(): void {
    lanSkips.clear();
    brokerSockets.networkChanged();
}

/* What a crash report says of the link to a machine: never its name or address. */
function linkKindOf(endpointId: string): { machine: MachineKind; link: LinkKind } {
    const endpoint = endpointById(endpointId);
    const local = endpointId === LOCAL_ENDPOINT_ID;
    return { machine: local ? 'local' : 'remote', link: !endpoint || (local && endpoint.direct !== true) ? 'socket' : 'direct' };
}

/*
 * Where a machine's next connection opens. The row of this machine opens on its own address, with a
 * ticket signed for over HTTP. Every other machine is reached through a route, which asks nothing of
 * an address that from another network is not there to ask, so the broker URL only names the attempt.
 */
function connectionAddressFor(endpointId: string): Promise<string> {
    return endpointId === LOCAL_ENDPOINT_ID ? socketAddressFor(endpointId) : Promise.resolve(endpointById(endpointId)?.brokerUrl ?? '');
}

/* This machine's own anonymous usage counts, over its own link; `pool` is read only when something counts. */
export const machineUsage = localUsage(() => pool.peek(LOCAL_ENDPOINT_ID));

/*
 * One connection per daemon, each with its own reconnect loop; nothing here opens one until it is
 * held. The address is worked out per attempt, because every connection signs for its own ticket.
 * On the web client the row of this machine opens nothing, since no daemon answers on the page's own origin.
 */
export const pool = new TransportPool({
    open: ({ id }: Endpoint) =>
        !hasLocalMachine() && id === LOCAL_ENDPOINT_ID
            ? new DormantTransport()
            : new LinkTransport(() => connectionAddressFor(id), linkFor(id), {
                  maxPauseMs: id === LOCAL_ENDPOINT_ID ? RECONNECT_QUICK_MAX_MS : RECONNECT_AWAY_MAX_MS,
                  report: (problem) => reportConnectionProblem({ ...problem, ...linkKindOf(id) }),
                  meter: bothMeters(
                      linkMetrics(recordPageMetric, () => linkKindOf(id).link === 'socket'),
                      linkUsage(
                          machineUsage,
                          () => id,
                          (link) => `connections.${linkPathOf({ ...link, socket: linkKindOf(id).link === 'socket' })}`
                      )
                  )
              })
});

/* The machine the person is working on, as one transport. Everything cwd-shaped and node-shaped talks through it. */
export const transport = new ActiveTransport({
    source: pool,
    activeId: () => useEndpoints.getState().activeId,
    subscribeActive: (handler) =>
        useEndpoints.subscribe((state, before) => {
            if (state.activeId !== before.activeId) {
                handler();
            }
        })
});

/*
 * The link of one machine by id if this client has one, and null otherwise. It never opens one. A
 * link opens only for a hold (a workspace with a project, a dialog about the machine) or through
 * `ensureMachine`, so a call site that means to reach a machine takes one of those first.
 */
export function transportFor(endpointId: string): Transport | null {
    return pool.peek(endpointId);
}

const machineTransports = new MachineTransports(pool);

export function machineTransport(endpointId: string): Transport {
    return machineTransports.of(endpointId);
}

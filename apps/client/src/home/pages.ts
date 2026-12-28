import type { ChatSendExtras } from '@adecore/agents-react/chat';
import type { HomeChat, HomeDevice, HomeState } from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect } from 'react';
import { create } from 'zustand';
import { isDesktop } from '@/desktop/bridge';
import { currentClientLabel } from '@/endpoint/client-label';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { homeDeviceId } from '@/state/home';
import { isThisMachine } from '@/state/local-machine';
import { useServers, type ServerInfo } from '@/state/server';
import { transportFor } from '@/transport';
import { TransportError, fireAndForget, isConnectionError, type Transport } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { useEndpointConnection } from '@/transport/status';
import { chatClientFor } from '@/workspace/connections';
import { connectedTransport } from '@/workspace/reach';
import { homeErrorOf } from './home-errors';

const DEVICE_NAME_LENGTH = 120;

interface HomePages {
    /* The last page of each machine, which stays on screen while the machine is away. */
    byEndpoint: Record<string, HomeState>;
    failures: Record<string, string>;
    /* The link over which each machine knows which device this is, which a question and a reading need. */
    met: Record<string, Transport>;
    /* How often a person asked again after a failure. */
    retries: number;
}

const usePages = create<HomePages>(() => ({ byEndpoint: {}, failures: {}, met: {}, retries: 0 }));

/* How many pages each machine told of by itself. An answer to a question from before the last one is the older of the two. */
const told = new Map<string, number>();

function toldBy(endpointId: string): number {
    return told.get(endpointId) ?? 0;
}

function without<Value>(record: Record<string, Value>, key: string): Record<string, Value> {
    const { [key]: _gone, ...rest } = record;

    return rest;
}

function keep(endpointId: string, state: HomeState): void {
    usePages.setState(({ byEndpoint }) => ({ byEndpoint: { ...byEndpoint, [endpointId]: state } }));
}

/* Keeps the page a question is answered with, unless the machine told of a newer one meanwhile. */
async function keepAnswer(endpointId: string, question: () => Promise<HomeState>): Promise<void> {
    const before = toldBy(endpointId);
    const state = await question();

    if (toldBy(endpointId) === before) {
        keep(endpointId, state);
    }
}

function forgetFailure(endpointId: string): void {
    usePages.setState(({ failures }) => ({ failures: without(failures, endpointId) }));
}

/* Says who this is, and notes that the machine knows for as long as this connection stands. */
async function meet(endpointId: string, link: Transport, name: string): Promise<HomeState> {
    const state = await link.request('home.watch', { device: deviceOf(name) });

    if (link.status === 'open' && usePages.getState().met[endpointId] !== link) {
        usePages.setState(({ met }) => ({ met: { ...met, [endpointId]: link } }));

        const off = link.subscribeStatus((status) => {
            if (status !== 'open') {
                off();
                usePages.setState(({ met }) => (met[endpointId] === link ? { met: without(met, endpointId) } : {}));
            }
        });
    }

    return state;
}

function isMet({ met }: HomePages, endpointId: string): boolean {
    return met[endpointId] !== undefined && met[endpointId] === transportFor(endpointId);
}

/* Resolves once this connection may read what stands in the Home chat, which the machine refuses to one it does not know. */
export function whenMet(endpointId: string): Promise<void> {
    const settled = (pages: HomePages): 'met' | 'failed' | null =>
        isMet(pages, endpointId) ? 'met' : pages.failures[endpointId] !== undefined || transportFor(endpointId)?.status !== 'open' ? 'failed' : null;

    return new Promise((resolve, reject) => {
        const check = (pages: HomePages): boolean => {
            const outcome = settled(pages);

            if (outcome === 'met') {
                resolve();
            } else if (outcome === 'failed') {
                reject(new TransportError('not-connected', pages.failures[endpointId] ?? i18next.t('project:error.machineDisconnected')));
            }

            return outcome !== null;
        };

        if (check(usePages.getState())) {
            return;
        }

        const stop = (): void => {
            offPages();
            offStatus?.();
        };

        const again = (): void => {
            if (check(usePages.getState())) {
                stop();
            }
        };

        const offPages = usePages.subscribe(again);
        const offStatus = transportFor(endpointId)?.subscribeStatus(again);
    });
}

/* Without following the page, for what stands beside the one that does. */
export function useKeptHome(endpointId: string | null): HomeState | null {
    return usePages((pages) => (endpointId === null ? null : (pages.byEndpoint[endpointId] ?? null)));
}

export function retryHomePage(endpointId: string): void {
    usePages.setState(({ failures, retries }) => ({ failures: without(failures, endpointId), retries: retries + 1 }));
}

export function homePageOf(endpointId: string): HomeState | null {
    return usePages.getState().byEndpoint[endpointId] ?? null;
}

/* What a person calls this device: their computer where the app runs a machine on it, and the browser or app with its system elsewhere. */
function deviceName(machine: ServerInfo | undefined): string {
    const name = machine?.label?.trim() || machine?.model?.trim() || currentClientLabel();

    return name.slice(0, DEVICE_NAME_LENGTH);
}

function thisMachine(servers: Record<string, ServerInfo>): ServerInfo | undefined {
    return isThisMachine(LOCAL_ENDPOINT_ID) ? servers[LOCAL_ENDPOINT_ID] : undefined;
}

function deviceOf(name: string): HomeDevice {
    return { id: homeDeviceId(), name, kind: isDesktop() ? 'desktop' : 'web' };
}

/*
 * `outdated` is a machine from before Home, which is still in every list over the machines. `failed` can come with the
 * page there was, which is no longer followed.
 */
export type HomeStanding = 'none' | 'loading' | 'ready' | 'away' | 'outdated' | 'failed';

export interface HomePage {
    standing: HomeStanding;
    state: HomeState | null;
    failure: string | null;
}

/* The page of this device on its Home machine, followed for as long as this is on screen. */
export function useHomePage(endpointId: string | null): HomePage {
    const connection = useEndpointConnection(endpointId ?? '');
    const answers = useMachineAnswers(endpointId ?? '', 'home.watch');
    const name = deviceName(useServers((state) => thisMachine(state.byEndpoint)));
    const state = useKeptHome(endpointId);
    const met = usePages((pages) => endpointId !== null && isMet(pages, endpointId));
    const retries = usePages((pages) => pages.retries);
    const failure = usePages((pages) => (endpointId === null ? null : (pages.failures[endpointId] ?? null)));
    const open = endpointId !== null && connection.status === 'open';
    const watches = open && answers;

    useEffect(() => {
        const link = endpointId === null || !watches ? null : transportFor(endpointId);

        if (endpointId === null || link === null) {
            return;
        }

        const id = homeDeviceId();
        let over = false;

        const off = link.on('home.changed', (next) => {
            if (next.deviceId === id) {
                told.set(endpointId, toldBy(endpointId) + 1);
                keep(endpointId, next);
            }
        });

        keepAnswer(endpointId, () => meet(endpointId, link, name)).catch((e: unknown) => {
            // A connection that went is said by the box, and the next one watches again.
            if (!over && !isConnectionError(e)) {
                usePages.setState(({ failures }) => ({ failures: { ...failures, [endpointId]: homeErrorOf(e) } }));
            }
        });

        return () => {
            over = true;
            off();
            // It was about this watch, and the next one starts without it.
            forgetFailure(endpointId);

            if (link.status === 'open') {
                void fireAndForget('home.unwatch', link.request('home.unwatch', {}));
            }
        };
    }, [endpointId, watches, name, retries]);

    if (endpointId === null) {
        return { standing: 'none', state: null, failure: null };
    }

    if (open && !answers) {
        return { standing: 'outdated', state: null, failure: null };
    }

    if (!open) {
        return { standing: connection.attempts === 0 && state === null ? 'loading' : 'away', state, failure: null };
    }

    return { standing: failure !== null ? 'failed' : state !== null && met ? 'ready' : 'loading', state, failure };
}

/* Whether an agent wrote anything on this page, which is what taking over another one would replace. */
export function hasPage(state: HomeState): boolean {
    return state.document.heading !== null || state.document.cards.length > 0;
}

/*
 * Replaces the page of this device with a copy of another one's. `changed` when the page moved on after the
 * person saw it; the newest one is on screen by then, for them to decide about again.
 */
export async function takeHome(machineId: string, from: string, baseRev: number): Promise<'taken' | 'changed'> {
    const { endpointId, transport } = await connectedTransport(machineId);
    const deviceId = homeDeviceId();

    try {
        await keepAnswer(endpointId, () => transport.request('home.take', { deviceId, from, baseRev }));

        return 'taken';
    } catch (e) {
        if (e instanceof TransportError && e.code === 'rev-conflict') {
            await keepAnswer(endpointId, () => meet(endpointId, transport, deviceName(thisMachine(useServers.getState().byEndpoint))));

            return 'changed';
        }

        throw e;
    }
}

export async function forgetHomeDevice(machineId: string, deviceId: string): Promise<void> {
    const { endpointId, transport } = await connectedTransport(machineId);
    await transport.request('home.forget', { deviceId });
    const state = homePageOf(endpointId);

    if (state !== null) {
        keep(endpointId, { ...state, devices: state.devices.filter((device) => device.id !== deviceId) });
    }
}

/* The Home chat, ready to be asked something. A quiet one leaves the memory of its machine, so this goes before every question. */
async function startHomeChat(machineId: string): Promise<HomeChat & { endpointId: string }> {
    const { endpointId, transport } = await connectedTransport(machineId);
    const chat = await transport.request('home.start', {});
    const now = homePageOf(endpointId);

    if (now !== null && now.chat?.chatId !== chat.chatId) {
        keep(endpointId, { ...now, chat });
    }

    return { ...chat, endpointId };
}

/*
 * Asks the Home chat, which is made with the first question. A start that failed or went unanswered carried no
 * question, so it gets a code of its own: the text can be offered again (`failedSendOutcome`).
 */
export async function askHome(machineId: string, text: string, extras?: ChatSendExtras): Promise<void> {
    const { endpointId, chatId } = await startHomeChat(machineId).catch((e: unknown): never => {
        throw new TransportError('not-asked', homeErrorOf(e), e instanceof Error ? { cause: e } : undefined);
    });
    const chats = chatClientFor(endpointId);

    if (chats === null) {
        throw new TransportError('no-machine', 'This machine is no longer in the list');
    }

    await chats.send(chatId, text, extras);
}

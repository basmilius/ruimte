import type { ChatSendExtras } from '@adecore/agents-react/chat';
import type { HomeChat, HomeDevice, HomePreparePayload, HomeState } from '@ruimte/contracts';
import i18next from 'i18next';
import { useEffect } from 'react';
import { create } from 'zustand';
import { isDesktop } from '@/desktop/bridge';
import { currentClientLabel } from '@/endpoint/client-label';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { homeDeviceId, keepHomeChats, useHome } from '@/state/home';
import { isThisMachine } from '@/state/local-machine';
import { useServers, type ServerInfo } from '@/state/server';
import { transportFor } from '@/transport';
import { TransportError, fireAndForget, isConnectionError, readOnEveryOpen, type Transport } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { useEndpointConnection } from '@/transport/status';
import { chatClientFor } from '@/workspace/connections';
import { connectedTransport } from '@/workspace/reach';
import { homeErrorOf } from './home-errors';

const DEVICE_NAME_LENGTH = 120;

/*
 * Only the watch of the Home on screen writes here (`useHomePage`): what it is answered with, and what the machine
 * tells after. A machine tells a watching client of every change before it answers the request that made it, so
 * taking over a page or starting the chat writes nothing itself.
 */
interface HomePages {
    /* The machine whose Home is on screen, whether it is connected or not. */
    shown: string | null;
    /* The last page of each machine, which stays on screen while the machine is away. */
    byEndpoint: Record<string, HomeState>;
    failures: Record<string, string>;
    /* The link over which each machine knows which device this is, which a question and a reading need. */
    met: Record<string, Transport>;
    /* How often a person asked again after a failure. */
    retries: number;
}

const usePages = create<HomePages>(() => ({ shown: null, byEndpoint: {}, failures: {}, met: {}, retries: 0 }));

function without<Value>(record: Record<string, Value>, key: string): Record<string, Value> {
    const { [key]: _gone, ...rest } = record;

    return rest;
}

/* The empty chat counts too, since its question may go out while Home closes. */
function keepChatsOf(endpointId: string, { chat, next, leaving = [] }: HomeState): void {
    keepHomeChats(
        endpointId,
        [chat, next, ...leaving].flatMap((kept) => kept?.chatId ?? [])
    );
}

/* Whether the Home of this machine is on screen, for an answer that comes after a person went on. */
export function showsHomeOf(endpointId: string): boolean {
    return usePages.getState().shown === endpointId;
}

/* Follows the page of this device until the returned stop, asking anew whenever the link opens again. */
function followPage(endpointId: string, link: Transport, name: string): () => void {
    const id = homeDeviceId();
    let ask = 0;
    /* The machine told of a page since the last ask, and that one is newer than the answer to it. */
    let told = false;

    const forget = (): void => {
        // What is still to be answered was asked over a link that went, or for a Home that closed.
        ask += 1;
        usePages.setState(({ met, failures }) => ({ met: without(met, endpointId), failures: without(failures, endpointId) }));
    };

    const watch = async (): Promise<void> => {
        const mine = ++ask;
        told = false;

        try {
            const state = await link.request('home.watch', { device: deviceOf(name) });

            if (mine === ask) {
                usePages.setState(({ met, byEndpoint }) => ({
                    met: { ...met, [endpointId]: link },
                    byEndpoint: told ? byEndpoint : { ...byEndpoint, [endpointId]: state }
                }));

                if (!told) {
                    keepChatsOf(endpointId, state);
                }
            }
        } catch (e) {
            // A connection that went is said by the box, and the next one watches again.
            if (mine === ask && !isConnectionError(e)) {
                usePages.setState(({ failures }) => ({ failures: { ...failures, [endpointId]: homeErrorOf(e) } }));
            }
        }
    };

    const offChanged = link.on('home.changed', (next) => {
        if (next.deviceId === id) {
            told = true;
            usePages.setState(({ byEndpoint }) => ({ byEndpoint: { ...byEndpoint, [endpointId]: next } }));
            keepChatsOf(endpointId, next);
        }
    });
    const offOpen = readOnEveryOpen(link, () => void watch(), forget);

    return () => {
        offChanged();
        offOpen();
        forget();

        if (link.status === 'open') {
            void fireAndForget('home.unwatch', link.request('home.unwatch', {}));
        }
    };
}

function isMet({ met }: HomePages, endpointId: string): boolean {
    return met[endpointId] !== undefined && met[endpointId] === transportFor(endpointId);
}

/*
 * Resolves once this connection may ask the Home chat something, which the machine then knows the device of. Rejects
 * where nothing brings that about: a watch that failed, a link that is down, and a Home that is no longer on screen.
 */
export function whenMet(endpointId: string): Promise<void> {
    const settled = (pages: HomePages): 'met' | 'failed' | null => {
        if (isMet(pages, endpointId)) {
            return 'met';
        }

        const over = pages.shown !== endpointId || pages.failures[endpointId] !== undefined || transportFor(endpointId)?.status !== 'open';

        return over ? 'failed' : null;
    };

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

        return endpointId === null || link === null ? undefined : followPage(endpointId, link, name);
    }, [endpointId, watches, name, retries]);

    useEffect(() => {
        usePages.setState({ shown: endpointId });
        useHome.setState({ shown: endpointId });

        return () => {
            usePages.setState({ shown: null });
            useHome.setState({ shown: null });
        };
    }, [endpointId]);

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

/* Whether there is anything on this page to show. */
export function hasPage(state: HomeState): boolean {
    return state.document.heading !== null || state.document.cards.length > 0;
}

/*
 * Whether taking over another page would replace something. A newer machine may keep cards here that this version
 * leaves out, so the time the page was written counts too, and a machine that names none is not taken for empty.
 */
export function mayLosePage(state: HomeState): boolean {
    return hasPage(state) || state.devices.find((device) => device.id === state.deviceId)?.updatedAt !== null;
}

/*
 * Replaces the page of this device with a copy of another one's. `changed` when the page moved on after the
 * person saw it; the machine told of the newest one by then, for them to decide about again.
 */
export async function takeHome(machineId: string, from: string, baseRev: number): Promise<'taken' | 'changed'> {
    const { transport } = await connectedTransport(machineId);

    try {
        await transport.request('home.take', { deviceId: homeDeviceId(), from, baseRev });

        return 'taken';
    } catch (e) {
        if (e instanceof TransportError && e.code === 'rev-conflict') {
            return 'changed';
        }

        throw e;
    }
}

export async function forgetHomeDevice(machineId: string, deviceId: string): Promise<void> {
    const { transport } = await connectedTransport(machineId);
    await transport.request('home.forget', { deviceId });
}

interface MetMachine {
    endpointId: string;
    transport: Transport;
}

/* The link to the machine, once it knows which device this is: whose chat it is about would be unknown otherwise. */
async function metMachine(machineId: string): Promise<MetMachine> {
    const { endpointId, transport } = await connectedTransport(machineId);
    await whenMet(endpointId);

    return { endpointId, transport };
}

type ReadyChat = HomeChat & { endpointId: string };

/* The empty chat for the next question. A quiet one leaves the memory of its machine, so this goes before every question. */
async function nextChat({ endpointId, transport }: MetMachine, payload: HomePreparePayload = {}): Promise<ReadyChat> {
    return { ...(await transport.request('home.prepare', payload)), endpointId };
}

/* The chat of the last question, ready for another message. Another window may have asked something since, whose answer this message is not about. */
async function lastChat(machineId: string, chatId: string): Promise<ReadyChat> {
    const { endpointId, transport } = await metMachine(machineId);
    const last = await transport.request('home.start', {});

    if (last.chatId !== chatId) {
        throw new TransportError('chat-replaced', 'Another question took the place of this one');
    }

    return { ...last, endpointId };
}

/*
 * Makes the chat for the next question before there is one, so the prompt box has the model, the mode and the rest from
 * the start. This sends the agent nothing. Where it fails the box still takes a question, which tries again and says why.
 */
export function prepareHomeChat(machineId: string): void {
    void fireAndForget(
        'home.prepare',
        metMachine(machineId).then((machine) => nextChat(machine))
    );
}

/* The last question or switch of this window on each machine. */
const turns = new Map<string, Promise<void>>();

/*
 * Does what a person does with the empty chat of a machine in the order they did it, whether what came before failed or
 * not. The empty chat is taken only once the machine has the question, so one asked before that would get the same chat,
 * and a switch to another CLI would take a question along that was asked before it. The machine is met before the wait,
 * in which a person may have Home on another one.
 */
function inTurn(machineId: string, work: (met: Promise<MetMachine>) => Promise<void>): Promise<void> {
    const met = metMachine(machineId);
    const turn = Promise.allSettled([turns.get(machineId), met]).then(() => work(met));
    turns.set(machineId, turn);

    return turn;
}

/* Has the next question go to another CLI, which takes another chat. */
export function switchHomeChat(machineId: string, choice: Required<HomePreparePayload>): Promise<void> {
    return inTurn(machineId, async (met) => {
        await nextChat(await met, choice);
    });
}

/* Asks something from the prompt box, which a new chat answers. */
export function askHome(machineId: string, text: string, extras?: ChatSendExtras): Promise<void> {
    return inTurn(machineId, (met) =>
        sendTo(
            met.then((machine) => nextChat(machine)),
            text,
            extras
        )
    );
}

/* Goes on in the chat of the last question, the one the person has in front of them. */
export async function answerHome(machineId: string, chatId: string, text: string, extras?: ChatSendExtras): Promise<void> {
    await sendTo(lastChat(machineId, chatId), text, extras);
}

/*
 * A chat that could not be had carried no question, so that failure gets a code of its own: the text can be offered
 * again (`failedSendOutcome`).
 */
async function sendTo(ready: Promise<ReadyChat>, text: string, extras: ChatSendExtras | undefined): Promise<void> {
    const { endpointId, chatId } = await ready.catch((e: unknown): never => {
        throw new TransportError('not-asked', homeErrorOf(e), e instanceof Error ? { cause: e } : undefined);
    });
    const chats = chatClientFor(endpointId);

    if (chats === null) {
        throw new TransportError('no-machine', 'This machine is no longer in the list');
    }

    await chats.send(chatId, text, extras);
}

import type { ChatSendExtras } from '@adecore/agents-react/chat';
import { messageOf } from '@adecore/ui';
import type { HomeChat, HomeDevice, HomeState } from '@ruimte/contracts';
import { useEffect } from 'react';
import { create } from 'zustand';
import { isDesktop } from '@/desktop/bridge';
import { currentClientLabel } from '@/endpoint/client-label';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { homeDeviceId } from '@/state/home';
import { isThisMachine } from '@/state/local-machine';
import { useServers, type ServerInfo } from '@/state/server';
import { transportFor } from '@/transport';
import { TransportError, fireAndForget } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';
import { useEndpointConnection } from '@/transport/status';
import { chatClientFor } from '@/workspace/connections';
import { connectedTransport } from '@/workspace/reach';

const DEVICE_NAME_LENGTH = 120;

interface HomePages {
    /* The last page of each machine, which stays on screen while the machine is away. */
    byEndpoint: Record<string, HomeState>;
    failures: Record<string, string>;
    /* How often a person asked again after a failure. */
    retries: number;
}

const usePages = create<HomePages>(() => ({ byEndpoint: {}, failures: {}, retries: 0 }));

function keep(endpointId: string, state: HomeState): void {
    const { byEndpoint, failures } = usePages.getState();
    const { [endpointId]: _settled, ...rest } = failures;
    usePages.setState({ byEndpoint: { ...byEndpoint, [endpointId]: state }, failures: rest });
}

/* Without following the page, for what stands beside the one that does. */
export function useKeptHome(endpointId: string | null): HomeState | null {
    return usePages((pages) => (endpointId === null ? null : (pages.byEndpoint[endpointId] ?? null)));
}

export function retryHomePage(endpointId: string): void {
    const { failures, retries } = usePages.getState();
    const { [endpointId]: _again, ...rest } = failures;
    usePages.setState({ failures: rest, retries: retries + 1 });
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

/* `outdated` is a machine from before Home, which is still in every list over the machines. */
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
        let told = false;

        const off = link.on('home.changed', (next) => {
            if (next.deviceId === id) {
                told = true;
                keep(endpointId, next);
            }
        });

        link.request('home.watch', { device: deviceOf(name) }).then(
            (first) => {
                // An event that came before this answer is the newer of the two.
                if (!over && !told) {
                    keep(endpointId, first);
                }
            },
            (e: unknown) => {
                if (!over && !told) {
                    usePages.setState((pages) => ({ failures: { ...pages.failures, [endpointId]: messageOf(e) } }));
                }
            }
        );

        return () => {
            over = true;
            off();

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

    return { standing: state !== null ? 'ready' : failure !== null ? 'failed' : 'loading', state, failure };
}

/* Whether an agent wrote anything on this page, which is what taking over another one would replace. */
export function hasPage(state: HomeState): boolean {
    return state.document.heading !== null || state.document.cards.length > 0;
}

/*
 * Replaces the page of this device with a copy of another one's. `changed` when the page moved on after the
 * person saw it; the newest one is on screen by then, for them to decide about again.
 */
export async function takeHome(endpointId: string, from: string, baseRev: number): Promise<'taken' | 'changed'> {
    const { transport } = await connectedTransport(endpointId);
    const deviceId = homeDeviceId();

    try {
        keep(endpointId, await transport.request('home.take', { deviceId, from, baseRev }));

        return 'taken';
    } catch (e) {
        if (e instanceof TransportError && e.code === 'rev-conflict') {
            const device = deviceOf(deviceName(thisMachine(useServers.getState().byEndpoint)));
            keep(endpointId, await transport.request('home.watch', { device }));

            return 'changed';
        }

        throw e;
    }
}

export async function forgetHomeDevice(endpointId: string, deviceId: string): Promise<void> {
    const { transport } = await connectedTransport(endpointId);
    await transport.request('home.forget', { deviceId });
    const state = homePageOf(endpointId);

    if (state !== null) {
        keep(endpointId, { ...state, devices: state.devices.filter((device) => device.id !== deviceId) });
    }
}

/* The Home chat, ready to be asked something. A quiet one leaves the memory of its machine, so this goes before every question. */
async function startHomeChat(endpointId: string): Promise<HomeChat> {
    const { transport } = await connectedTransport(endpointId);
    const chat = await transport.request('home.start', {});
    const now = homePageOf(endpointId);

    if (now !== null && now.chat?.chatId !== chat.chatId) {
        keep(endpointId, { ...now, chat });
    }

    return chat;
}

/*
 * Asks the Home chat, which is made with the first question. A start that failed or went unanswered carried no
 * question, so it gets a code of its own: the text can be offered again (`failedSendOutcome`).
 */
export async function askHome(endpointId: string, text: string, extras?: ChatSendExtras): Promise<void> {
    const { chatId } = await startHomeChat(endpointId).catch((e: unknown): never => {
        throw new TransportError('not-asked', messageOf(e), e instanceof Error ? { cause: e } : undefined);
    });
    const chats = chatClientFor(endpointId);

    if (chats === null) {
        throw new TransportError('no-machine', 'This machine is no longer in the list');
    }

    await chats.send(chatId, text, extras);
}

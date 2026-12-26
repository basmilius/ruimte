import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import { messageOf } from '@adecore/ui';
import { KeepAwakeModeSchema, type FromMachine, type KeepAwakeMode } from '@ruimte/contracts';
import i18next from 'i18next';
import { perform } from '@/action-port/perform';
import { canKeepAwake, desktop, type DesktopBridge, type KeepAwakeRequest } from '@/desktop/bridge';
import { agentsWorking } from '@/state/agent-work';
import { subscribeChatStatuses } from '@/state/chats';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { hasLocalMachine } from '@/state/local-machine';
import { serverInfoOf, useServers, type ServerInfo } from '@/state/server';
import { useSessions, type SessionsByKey } from '@/state/sessions';
import { useSettings, type Settings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import { knownWord } from '@/transport-api/known-word';
import { TransportError, fireAndForget } from '@/transport-api/transport';
import { transportFor } from '@/transport/index';
import { adoptEndpointInfo } from '@/workspace/server-info';

export type KeepAwakeSettings = Pick<Settings, 'keepAwake' | 'keepAwakeOnBattery' | 'keepAwakeDisplay'>;

/*
 * Keep awake belongs to this computer's own machine: its daemon holds the block, with no window open
 * and for a phone that set it, and every change is written there. What this client kept itself before
 * that is handed to the machine once (`startKeepAwakeMove`). While the machine does not hold keep awake
 * (it has not answered, or cannot), `startKeepAwake` has the shell hold a block from those stored settings.
 */
function machineKeepsAwake(info: Pick<ServerInfo, 'keepAwakeAvailable'>): boolean {
    return info.keepAwakeAvailable;
}

function localInfo(): ServerInfo {
    return serverInfoOf(LOCAL_ENDPOINT_ID);
}

/*
 * A mode of a newer machine reads as `always`: it is not off, so nothing from before is moved over it,
 * and the rows under the choice stay as they are for it. A person who picks a mode here replaces it.
 */
function keepAwakeMode(word: FromMachine<KeepAwakeMode>): KeepAwakeMode {
    return knownWord(KeepAwakeModeSchema.options, word) ?? 'always';
}

export function keepAwakeChoice(info: ServerInfo = localInfo()): KeepAwakeSettings {
    return { keepAwake: keepAwakeMode(info.keepAwake), keepAwakeOnBattery: info.keepAwakeOnBattery, keepAwakeDisplay: info.keepAwakeDisplay };
}

/* Whether this computer's machine holds keep awake, inside a render. */
export function useMachineKeepsAwake(): boolean {
    return useServers((s) => hasLocalMachine() && machineKeepsAwake(s.byEndpoint[LOCAL_ENDPOINT_ID] ?? { keepAwakeAvailable: false }));
}

/* The setting as it stands, inside a render. Each field is selected on its own, so the choice is not a new object per call. */
export function useKeepAwakeChoice(): KeepAwakeSettings {
    const keepAwake = useServers((s) => keepAwakeMode(s.byEndpoint[LOCAL_ENDPOINT_ID]?.keepAwake ?? 'off'));
    const keepAwakeOnBattery = useServers((s) => s.byEndpoint[LOCAL_ENDPOINT_ID]?.keepAwakeOnBattery === true);
    const keepAwakeDisplay = useServers((s) => s.byEndpoint[LOCAL_ENDPOINT_ID]?.keepAwakeDisplay === true);
    return { keepAwake, keepAwakeOnBattery, keepAwakeDisplay };
}

/* Whether there is anything to keep awake: this computer's machine, or else a Mac shell that can hold a block of its own. Never without a machine here, since agents elsewhere are not this computer's to hold awake. */
export function keepAwakeAvailable(): boolean {
    return hasLocalMachine() && (machineKeepsAwake(localInfo()) || canKeepAwake());
}

/* The same as `keepAwakeAvailable` inside a render, which follows the machine as it answers. */
export function useKeepAwakeAvailable(): boolean {
    return useMachineKeepsAwake() || (hasLocalMachine() && canKeepAwake());
}

async function saveOnMachine(patch: Partial<KeepAwakeSettings> & { keepAwakeLidClosed?: boolean }): Promise<void> {
    if (!transportFor(LOCAL_ENDPOINT_ID)) {
        return;
    }
    await perform('machine.setIdentity', {
        endpointId: LOCAL_ENDPOINT_ID,
        keepAwake: patch.keepAwake,
        keepAwakeOnBattery: patch.keepAwakeOnBattery,
        keepAwakeDisplay: patch.keepAwakeDisplay,
        keepAwakeLidClosed: patch.keepAwakeLidClosed
    });
}

function showSaveFailed(e: unknown): void {
    useToasts.getState().show({
        id: 'keep-awake-save',
        kind: 'error',
        title: i18next.t('settings:agents.keepAwake.saveFailed'),
        description: messageOf(e, i18next.t('settings:machine.toast.unchanged'))
    });
}

export function setKeepAwake(patch: Partial<KeepAwakeSettings>): void {
    void saveOnMachine(patch).catch(showSaveFailed);
}

/*
 * Keep awake with the lid closed. Only a Mac whose daemon holds keep awake offers it, the switch works
 * once the sudoers rule is installed there, and that rule is this computer's to install or remove.
 */
export interface ClosedLid {
    offered: boolean;
    rule: boolean;
    on: boolean;
}

export function closedLidOf(
    info: Pick<ServerInfo, 'keepAwakeAvailable' | 'keepAwakeLidAvailable' | 'keepAwakeLidRule' | 'keepAwakeLidClosed'> | undefined
): ClosedLid {
    return info === undefined
        ? { offered: false, rule: false, on: false }
        : { offered: machineKeepsAwake(info) && info.keepAwakeLidAvailable, rule: info.keepAwakeLidRule, on: info.keepAwakeLidRule && info.keepAwakeLidClosed };
}

/* Whether the closed-lid row is drawn, outside a render: offered, and keep awake not off. */
export function closedLidOffered(): boolean {
    return hasLocalMachine() && closedLidOf(localInfo()).offered && keepAwakeChoice().keepAwake !== 'off';
}

/* The closed lid of this computer's machine, inside a render. */
export function useClosedLid(): ClosedLid {
    const info = useServers((s) => (hasLocalMachine() ? s.byEndpoint[LOCAL_ENDPOINT_ID] : undefined));
    return closedLidOf(info);
}

export function setKeepAwakeLidClosed(on: boolean): void {
    void saveOnMachine({ keepAwakeLidClosed: on }).catch(showSaveFailed);
}

/*
 * Installs or removes the rule on this computer's machine, after macOS asks for an administrator in its
 * own dialog. Resolves false when the person canceled that dialog, which is nothing to report.
 */
export async function setClosedLidRule(install: boolean): Promise<boolean> {
    const link = transportFor(LOCAL_ENDPOINT_ID);
    if (!link) {
        throw new Error(i18next.t('settings:machine.notAnswering'));
    }
    try {
        adoptEndpointInfo(
            LOCAL_ENDPOINT_ID,
            await link.request('endpoint.closedLidRule', {
                install,
                prompt: i18next.t(install ? 'settings:agents.keepAwake.lid.rule.prompt.install' : 'settings:agents.keepAwake.lid.rule.prompt.remove')
            })
        );
        return true;
    } catch (e) {
        if (e instanceof TransportError && e.code === 'closed-lid-cancelled') {
            return false;
        }
        throw e;
    }
}

const OFF: KeepAwakeSettings = { keepAwake: 'off', keepAwakeOnBattery: false, keepAwakeDisplay: false };

function isOff(settings: KeepAwakeSettings): boolean {
    return settings.keepAwake === OFF.keepAwake && settings.keepAwakeOnBattery === OFF.keepAwakeOnBattery && settings.keepAwakeDisplay === OFF.keepAwakeDisplay;
}

/*
 * What this client kept from before the machine held keep awake goes to the machine once and is then
 * dropped here. Only onto a machine still at its defaults: one a phone already set keeps what it has.
 * Returns what to send, or null for nothing.
 */
export function keepAwakeToMove(info: ServerInfo, settings: KeepAwakeSettings): KeepAwakeSettings | null {
    if (!machineKeepsAwake(info) || isOff(settings)) {
        return null;
    }
    return isOff(keepAwakeChoice(info)) ? settings : OFF;
}

/* Moves the old setting over as soon as this computer's machine says it holds keep awake. Returns the unsubscribe. */
export function startKeepAwakeMove(): () => void {
    let moving = false;
    const check = (): void => {
        if (moving || !hasLocalMachine()) {
            return;
        }
        const settings = useSettings.getState();
        const move = keepAwakeToMove(localInfo(), settings);
        if (move === null) {
            return;
        }
        moving = true;
        const send = isOff(move) ? Promise.resolve() : saveOnMachine(move);
        void fireAndForget(
            'saveOnMachine',
            send.then(() => useSettings.getState().update(OFF))
        ).finally(() => {
            moving = false;
        });
    };
    const off = useServers.subscribe(check);
    check();
    return off;
}

/*
 * The whole decision: the setting first, so nothing is counted for someone who never asked. Whether
 * the Mac is on battery is not in here; the shell sees that change and weighs it itself.
 */
export function keepAwakeWanted(settings: KeepAwakeSettings, sessions: SessionsByKey, chats: ChatStatuses): KeepAwakeRequest | null {
    if (settings.keepAwake === 'off') {
        return null;
    }
    if (settings.keepAwake === 'working' && !agentsWorking(sessions, chats)) {
        return null;
    }
    return { onBattery: settings.keepAwakeOnBattery, display: settings.keepAwake === 'always' && settings.keepAwakeDisplay };
}

function sameRequest(one: KeepAwakeRequest | null, other: KeepAwakeRequest | null): boolean {
    return one === other || (one !== null && other !== null && one.onBattery === other.onBattery && one.display === other.display);
}

/*
 * How to tell the shell, or undefined where there is none to tell or it is not a Mac. A shell from
 * before the request only knows a switch, which holds the system on any power source and never the
 * display; that is the closest it comes, until it restarts onto the new preload.
 */
export function keepAwakeTeller(bridge: DesktopBridge | null): ((request: KeepAwakeRequest | null) => void) | undefined {
    if (bridge?.platform !== 'darwin') {
        return undefined;
    }
    if (bridge.requestKeepAwake) {
        return bridge.requestKeepAwake;
    }
    const setKeepAwake = bridge.setKeepAwake;
    return setKeepAwake ? (request) => setKeepAwake(request !== null) : undefined;
}

/*
 * Holds the shell's power block for as long as the setting asks for one. Driven by the two stores the
 * hooks write into, so it moves with the first agent that starts and the last one that settles and
 * never polls. Takes the call to make, which a test hands a spy, so the only untested step is the IPC
 * send itself. Returns the unsubscribe, or null where there is no shell to ask.
 */
export function startKeepAwake(tell: ((request: KeepAwakeRequest | null) => void) | undefined = keepAwakeTeller(desktop())): (() => void) | null {
    if (!tell || !hasLocalMachine()) {
        return null;
    }
    // What the shell was last told. Turning the setting off mid-turn has to reach it as well.
    let held: KeepAwakeRequest | null = null;

    const check = (): void => {
        // The machine holds its own block, so the shell lets go of the one this window asked for.
        const wanted = machineKeepsAwake(localInfo())
            ? null
            : keepAwakeWanted(useSettings.getState(), useSessions.getState().byKey, useChats.getState().statusByKey);
        if (sameRequest(wanted, held)) {
            return;
        }
        held = wanted;
        tell(wanted);
    };

    const offSessions = useSessions.subscribe(check);
    const offChats = subscribeChatStatuses(check);
    const offSettings = useSettings.subscribe(check);
    const offServers = useServers.subscribe(check);
    // `always` holds from the start, before any store has moved.
    check();
    return () => {
        offSessions();
        offChats();
        offSettings();
        offServers();
        if (held !== null) {
            held = null;
            tell(null);
        }
    };
}

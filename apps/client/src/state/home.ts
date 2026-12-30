import { z } from 'zod';
import { create } from 'zustand';
import { storedIdLists, storedJson } from '@/state/stored-json';

export const HOME_DEVICE_STORAGE_KEY = 'ruimte.home.device';
export const HOME_MACHINE_STORAGE_KEY = 'ruimte.home.machine';
export const HOME_FOLDS_STORAGE_KEY = 'ruimte.home.folded';
export const HOME_CHATS_STORAGE_KEY = 'ruimte.home.chats';

const storedDevice = storedJson<string>(HOME_DEVICE_STORAGE_KEY, z.string().min(1).max(64));
const storedMachine = storedJson<string>(HOME_MACHINE_STORAGE_KEY, z.string().min(1));
const storedFolds = storedIdLists(HOME_FOLDS_STORAGE_KEY);
const storedChats = storedIdLists(HOME_CHATS_STORAGE_KEY);

/* The id for a page whose storage keeps nothing, which is then a device of its own for as long as it lasts. */
let unkept: string | null = null;

/*
 * The id this app's Home goes by on a machine, made the first time it is asked for. Read from the storage
 * each time, so a second window that opens meanwhile is the same device.
 */
export function homeDeviceId(): string {
    const kept = storedDevice.read();

    if (kept !== null) {
        return kept;
    }

    unkept ??= crypto.randomUUID();
    storedDevice.write(unkept);

    return unkept;
}

interface HomeStore {
    /* The machine a person picked to keep their Home, by row id. This machine and a lone one need no pick. */
    machine: string | null;
    /* What is folded, by place: the lists of the first column under `own`, the cards under their machine. */
    folded: Record<string, string[]>;
    /*
     * The chats of this device's Home by machine, as last heard while Home was on screen. Kept past that and over a
     * restart, so a window that shows a project still knows whose question it announces.
     */
    chats: Record<string, string[]>;
    /* The machine whose Home this window shows, or null while it shows a project. */
    shown: string | null;
    pickMachine(endpointId: string): void;
    setFolded(place: string, id: string, folded: boolean): void;
}

export const useHome = create<HomeStore>((set, get) => ({
    machine: storedMachine.read(),
    folded: storedFolds.read() ?? {},
    chats: storedChats.read() ?? {},
    shown: null,
    pickMachine(endpointId) {
        storedMachine.write(endpointId);
        set({ machine: endpointId });
    },
    setFolded(place, id, folded) {
        const others = (get().folded[place] ?? []).filter((entry) => entry !== id);
        const next = { ...get().folded, [place]: folded ? [...others, id] : others };
        storedFolds.write(next);
        set({ folded: next });
    }
}));

/* Every window shares these keys, so one that kept its first reading would write over what another folded. */
export function reloadHome(): void {
    useHome.setState({ machine: storedMachine.read(), folded: storedFolds.read() ?? {}, chats: storedChats.read() ?? {} });
}

export function keepHomeChats(endpointId: string, chatIds: string[]): void {
    const chats = { ...useHome.getState().chats, [endpointId]: chatIds };
    storedChats.write(chats);
    useHome.setState({ chats });
}

export function isHomeChat(endpointId: string, chatId: string): boolean {
    return useHome.getState().chats[endpointId]?.includes(chatId) ?? false;
}

export function useFolded(place: string, id: string): boolean {
    return useHome((state) => state.folded[place]?.includes(id) ?? false);
}

import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { VolumeAlert } from '@ruimte/contracts';
import { receiveWarnings } from '@/processes/volume-warnings';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { useProcessWarnings } from '@/state/processes';
import { useToasts } from '@/state/toasts';

const GB = 1024 ** 3;

let storage: PropertyDescriptor | undefined;

function volume(since: number, free = GB): VolumeAlert {
    return { id: 'volume:1', folder: '/work/atlas', free, total: 500 * GB, since };
}

function receive(...volumes: VolumeAlert[]): void {
    receiveWarnings(LOCAL_ENDPOINT_ID, { alerts: [], volumes });
}

function toasts() {
    return useToasts.getState().toasts;
}

beforeEach(() => {
    storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) }
    });
});

afterEach(() => {
    if (storage === undefined) {
        Reflect.deleteProperty(globalThis, 'localStorage');
    } else {
        Object.defineProperty(globalThis, 'localStorage', storage);
    }
    useProcessWarnings.getState().forget(LOCAL_ENDPOINT_ID);
});

test('a disk that gets low is told once, however its room moves, and again when it gets low anew', () => {
    receive(volume(1));
    expect(toasts()).toMatchObject([
        { title: expect.stringContaining('Disk nearly full on'), description: expect.stringContaining('/work/atlas'), persist: true }
    ]);

    useToasts.getState().dismiss(toasts()[0]!.id);
    receive(volume(1, GB / 2));
    expect(toasts()).toEqual([]);

    receive();
    receive(volume(2));
    expect(toasts()).toHaveLength(1);
});

test('a page that loads again does not repeat what was told', () => {
    receive(volume(1));
    useToasts.getState().dismiss(toasts()[0]!.id);
    useProcessWarnings.getState().forget(LOCAL_ENDPOINT_ID);

    receive(volume(1));

    expect(toasts()).toEqual([]);
});

test('the toast goes once the disk has room again, and a machine that sends no volumes warns of none', () => {
    receive(volume(1));
    receiveWarnings(LOCAL_ENDPOINT_ID, { alerts: [] });

    expect(toasts()).toEqual([]);
});

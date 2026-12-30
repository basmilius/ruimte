import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManualClock } from '@adecore/agents/testing';
import { DRAFT_LIMITS, type DraftSetPayload } from '@ruimte/contracts';
import { Dispatcher } from '../dispatcher.ts';
import { draftArea } from '../handlers/draft.ts';
import { askOnce } from '../handlers/test-helpers.ts';
import type { ClientAccess, SessionEvent } from '../wire.ts';
import { DraftStore } from './draft-store.ts';

const DESKTOP: ClientAccess = { reachability: 'loopback', sessionId: null };
const PHONE: ClientAccess = { reachability: 'lan', sessionId: 'phone' };

let home: string;
let path: string;
let clock: ManualClock;
let places: Map<string, string>;
let store: DraftStore;
let dispatcher: Dispatcher;
let heard: Record<'desktop' | 'phone', SessionEvent[]>;

function open(): DraftStore {
    return new DraftStore({ path, clock, projectOf: (chatId) => places.get(chatId) ?? null });
}

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ruimte-drafts-'));
    path = join(home, 'chat-drafts.json');
    clock = new ManualClock();
    places = new Map([
        ['chat-1', 'project-1'],
        ['chat-2', 'project-1']
    ]);
    store = open();
    heard = { desktop: [], phone: [] };
    store.subscribe('desktop', (event) => heard.desktop.push(event));
    store.subscribe('phone', (event) => heard.phone.push(event));
    dispatcher = new Dispatcher();
    draftArea({ drafts: store, deviceOf: async (access) => (access?.sessionId === 'phone' ? 'iPhone' : 'Studio') }).handlers!(dispatcher);
});

afterEach(async () => {
    await rm(home, { recursive: true, force: true });
});

function set(client: 'desktop' | 'phone', payload: Partial<DraftSetPayload>) {
    return askOnce(dispatcher, { id: client, access: client === 'phone' ? PHONE : DESKTOP }, 'draft.set', {
        chatId: 'chat-1',
        draft: null,
        baseRev: null,
        ...payload
    });
}

describe('a draft on the machine', () => {
    test('goes to the other devices with the name of the one it was typed on, and outlives a restart', async () => {
        const rev = clock.now();
        const saved = { chatId: 'chat-1', rev, draft: { text: 'Half a' }, device: 'Studio', files: 2 };
        expect(await set('desktop', { draft: { text: 'Half a' }, files: 2 })).toMatchObject({ ok: true, result: { saved: true, current: saved } });
        expect(heard.phone).toEqual([{ event: 'draft.changed', payload: saved }]);
        expect(heard.desktop).toEqual([]);

        store = open();
        expect(store.list()).toEqual([saved]);
        // The clock did not move, and a later save still has the higher rev.
        expect(store.set('desktop', undefined, { chatId: 'chat-1', draft: { text: 'Half a word' }, baseRev: rev })?.current.rev).toBe(rev + 1);
    });

    test('is not replaced by one typed over an older save, and the answer has what stands', async () => {
        const rev = clock.now();
        await set('desktop', { draft: { text: 'From the desk' } });
        const refused = await set('phone', { draft: { text: 'From the phone' } });
        expect(refused).toMatchObject({ ok: true, result: { saved: false, current: { rev, draft: { text: 'From the desk' }, device: 'Studio' } } });
        // Not even by an empty one: the phone sent what it had, which was something else.
        expect(await set('phone', { baseRev: rev - 1 })).toMatchObject({ ok: true, result: { saved: false } });
        expect(await set('phone', { draft: { text: 'From the desk' } })).toMatchObject({ ok: true, result: { saved: true, current: { rev } } });
    });

    test('that was sent stays as sent, so a device that was away clears its copy, and takes any new text', async () => {
        const rev = clock.now();
        await set('desktop', { draft: { text: 'Ship it' } });
        await set('desktop', { baseRev: rev });
        expect(store.list()).toEqual([{ chatId: 'chat-1', rev: rev + 1, draft: null, device: 'Studio' }]);
        expect(await set('phone', { draft: { text: 'And then?' }, baseRev: rev })).toMatchObject({ ok: true, result: { saved: true } });
    });

    test('goes with its chat, and along with one that moves to another project', async () => {
        await set('desktop', { draft: { text: 'one' } });
        await set('desktop', { chatId: 'chat-2', draft: { text: 'two' } });
        places.delete('chat-1');
        places.set('chat-2', 'project-2');
        store.places('project-1', new Set());
        expect(store.list().map((draft) => draft.chatId)).toEqual(['chat-2']);
        expect(await readFile(path, 'utf8')).not.toContain('"one"');
        store.places('project-2', new Set(['chat-2']));
        expect(store.list()).toHaveLength(1);
        expect(await set('desktop', { draft: { text: 'one' } })).toMatchObject({ ok: false, error: { code: 'node-not-found' } });
    });

    test('has a limit, and past the count the ones that were sent go first', async () => {
        expect(await set('desktop', { draft: { text: 'x'.repeat(DRAFT_LIMITS.bytes) } })).toMatchObject({ ok: false });

        // Without a file, since every save writes the whole of it.
        const full = new DraftStore({ clock, projectOf: () => 'project-1' });
        full.set('desktop', undefined, { chatId: 'chat-1', draft: { text: 'first' }, baseRev: null });
        full.set('desktop', undefined, { chatId: 'chat-2', draft: null, baseRev: null });

        for (let i = 0; i < 499; i++) {
            full.set('desktop', undefined, { chatId: `more-${i}`, draft: { text: 'more' }, baseRev: null });
        }

        const kept = full.list().map((draft) => draft.chatId);
        expect(kept).toHaveLength(500);
        expect(kept).toContain('chat-1');
        expect(kept).not.toContain('chat-2');
    });

    test('is closed to another machine', async () => {
        await set('desktop', { draft: { text: 'Mine' } });

        for (const [type, payload] of [
            ['draft.list', {}],
            ['draft.set', { chatId: 'chat-1', draft: null, baseRev: null }]
        ] as const) {
            expect(await askOnce(dispatcher, { id: 'peer', access: { ...PHONE, peer: { machineId: 'mini' } } }, type, payload)).toMatchObject({
                ok: false,
                error: { code: 'forbidden' }
            });
        }
    });

    test('never reaches the log, not even from a file that does not read', async () => {
        await writeFile(path, 'secret words of a person');
        const warn = spyOn(console, 'warn').mockImplementation(() => {});

        try {
            expect(open().list()).toEqual([]);
            expect(warn.mock.calls.flat().join(' ')).not.toMatch(/secret|words/);
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });
});

import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { EMPTY_DRAFT, isEmptyDraft, readDraft, writeDraft, type ChatDraft } from '@adecore/agents-react/chat';
import type { DraftContent, StoredDraft } from '@ruimte/contracts';
import { TransportError } from '@/transport-api/transport';
import { FakeMachine } from '../../testing/fake-machine';
import { memoryStorage } from '../../testing/memory-storage';
import { turnOver } from '../../testing/settle';
import { chooseDraft, DRAFT_PAUSE_MS, noteDraftChange, showDraftOf, useDraftSync, watchDrafts } from './draft-sync';

const CHAT = 'draft-sync-chat';
const KEY = `studio:${CHAT}`;

let machine: FakeMachine;
/* What the machine keeps for the chat, by the rules of its own store. */
let kept: StoredDraft | null;
let stop: () => void;
let before: PropertyDescriptor | undefined;

function content(text: string): DraftContent {
    return { text, mentions: [], skills: [], chats: [], references: [] };
}

function typeHere(text: string, extra: Partial<ChatDraft> = {}): void {
    writeDraft(CHAT, { ...EMPTY_DRAFT, text, ...extra });
}

/* The other device saved this, which the machine tells here. */
function saveElsewhere(text: string | null, extra: Partial<StoredDraft> = {}): void {
    kept = { chatId: CHAT, rev: (kept?.rev ?? 0) + 1, draft: text === null ? null : content(text), device: 'Laptop', ...extra };

    if (machine.status === 'open') {
        machine.emit('draft.changed', kept);
    }
}

async function pause(): Promise<void> {
    jest.advanceTimersByTime(DRAFT_PAUSE_MS);
    await turnOver();
}

function saves() {
    return machine.requests('draft.set').map(({ draft }) => draft?.text ?? null);
}

function conflict() {
    return useDraftSync.getState().conflicts[KEY];
}

function start(answers = true): void {
    stop = watchDrafts('studio', machine, () => answers);
    showDraftOf('studio', CHAT);
}

beforeEach(() => {
    jest.useFakeTimers();
    before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true, writable: true });
    typeHere('');
    kept = null;
    machine = new FakeMachine();
    machine.answer('draft.list', () => ({ drafts: kept === null ? [] : [kept] }));
    machine.answer('draft.set', ({ chatId, draft, baseRev, files }) => {
        if (kept !== null && kept.draft !== null && kept.rev !== baseRev && kept.draft.text !== draft?.text) {
            return { saved: false, current: kept };
        }

        kept = { chatId, rev: (kept?.rev ?? 0) + 1, draft, device: 'Studio', ...(files === undefined ? {} : { files }) };

        return { saved: true, current: kept };
    });
});

afterEach(() => {
    stop();
    typeHere('');
    jest.useRealTimers();

    if (before === undefined) {
        Reflect.deleteProperty(globalThis, 'localStorage');
    } else {
        Object.defineProperty(globalThis, 'localStorage', before);
    }
});

describe('a draft typed here', () => {
    test('goes to the machine once the typing pauses, and is emptied there as soon as it was sent', async () => {
        start();
        await turnOver();
        typeHere('Also send');
        jest.advanceTimersByTime(DRAFT_PAUSE_MS - 1);
        typeHere('Also send a mail');
        jest.advanceTimersByTime(DRAFT_PAUSE_MS - 1);
        await turnOver();
        expect(saves()).toEqual([]);
        jest.advanceTimersByTime(1);
        await turnOver();
        expect(saves()).toEqual(['Also send a mail']);

        typeHere('');
        jest.advanceTimersByTime(0);
        await turnOver();
        expect(saves()).toEqual(['Also send a mail', null]);
        expect(kept?.draft).toBeNull();
    });

    test('while the link was down goes over once it is back, also after a reload', async () => {
        start();
        await turnOver();
        typeHere('Before');
        await pause();
        machine.drop();
        typeHere('Before and after');
        await pause();
        stop();
        start();
        machine.reopen();
        await turnOver();
        expect(kept?.draft?.text).toBe('Before and after');
        expect(conflict()).toBeUndefined();
    });

    test('says how many files stay here, and never sends one', async () => {
        start();
        await turnOver();
        typeHere('Look at this', { attachments: [{ name: 'shot.png', mime: 'image/png', data: 'c2VjcmV0' }] });
        await pause();
        expect(machine.requests('draft.set')).toMatchObject([{ files: 1, draft: { text: 'Look at this' } }]);
        expect(JSON.stringify(machine.sent)).not.toContain('c2VjcmV0');
    });

    test('stays here on a machine without the requests, and when it is too long', async () => {
        start(false);
        typeHere('Quiet');
        await pause();
        expect(machine.sent).toEqual([]);
        stop();
        start();
        await turnOver();
        typeHere('x'.repeat(70_000));
        await pause();
        expect(saves()).toEqual(['Quiet']);
        expect(readDraft(CHAT).text).toHaveLength(70_000);
    });

    test('a refusal that names the very save it was typed over is not asked again', async () => {
        machine.answer('draft.set', () => ({ saved: false, current: { chatId: CHAT, rev: 0, draft: null } }));
        start();
        await turnOver();
        typeHere('Again');
        await pause();
        await turnOver();
        expect(saves().length).toBeLessThanOrEqual(2);
    });
});

describe('a quote in a draft', () => {
    const quotes = [{ from: 0, to: 10, answer: { from: 11, to: 15 }, source: { kind: 'reply' as const, itemId: 'answer-1' } }];

    test('goes along, and a machine that drops it is not asked to save it again', async () => {
        machine.answer('draft.set', ({ chatId, draft }) => {
            const { quotes: _dropped, ...known } = draft!;
            kept = { chatId, rev: (kept?.rev ?? 0) + 1, draft: known };

            return { saved: true, current: kept };
        });
        start();
        await turnOver();
        typeHere('An earlier\nWhy?', { quotes });
        await pause();
        await turnOver();
        expect(machine.requests('draft.set')).toMatchObject([{ draft: { quotes } }]);
        expect(readDraft(CHAT).quotes).toEqual(quotes);
        expect(conflict()).toBeUndefined();
    });

    test('that a machine kept beside the text is read into it', async () => {
        kept = { chatId: CHAT, rev: 1, draft: { text: 'Why?', quote: 'An earlier', quoteSource: 'answer-1' } };
        start();
        await turnOver();
        expect(readDraft(CHAT)).toMatchObject({ text: 'An earlier\nWhy?', quotes: [{ source: { kind: 'reply', itemId: 'answer-1' } }] });
        await pause();
        expect(saves()).toEqual([]);
    });
});

test('a page whose storage refuses never asks about its own draft', async () => {
    Object.defineProperty(globalThis, 'localStorage', {
        value: {
            getItem: () => null,
            setItem: () => {
                throw new Error('full');
            },
            removeItem: () => undefined
        },
        configurable: true,
        writable: true
    });
    start();
    await turnOver();
    typeHere('One');
    await pause();
    typeHere('One two');
    await pause();
    expect(conflict()).toBeUndefined();
});

describe('a draft typed on another device', () => {
    test('is in an empty composer at once, with where it came from until someone touches it', async () => {
        saveElsewhere('With a link to', { files: 2 });
        start();
        await turnOver();
        expect(readDraft(CHAT).text).toBe('With a link to');
        expect(useDraftSync.getState().arrived[KEY]).toMatchObject({ device: 'Laptop', files: 2 });
        expect(saves()).toEqual([]);
        typeHere('With a link to the invoice');
        expect(useDraftSync.getState().arrived[KEY]).toBeUndefined();
        await pause();
        expect(kept?.draft?.text).toBe('With a link to the invoice');
    });

    test('that is new while the list is read is kept', async () => {
        machine.answer('draft.list', () => {
            const drafts = kept === null ? [] : [kept];

            saveElsewhere('Typed there');

            return { drafts };
        });
        start();
        await turnOver();
        typeHere('Typed there and here');
        await pause();
        expect(machine.requests('draft.set')).toMatchObject([{ baseRev: 1, draft: { text: 'Typed there and here' } }]);
    });

    test('is forgotten once a later list no longer names it', async () => {
        saveElsewhere('Typed there');
        start();
        await turnOver();
        machine.drop();
        kept = null;
        machine.reopen();
        await turnOver();
        expect(machine.requests('draft.set')).toMatchObject([{ baseRev: null, draft: { text: 'Typed there' } }]);
    });

    test('that was sent there while this one was closed does not come back', async () => {
        start();
        await turnOver();
        typeHere('One');
        await pause();
        machine.drop();
        saveElsewhere(null);
        stop();
        machine.reopen();
        start();
        await turnOver();
        expect(saves()).toEqual(['One']);
        expect(kept?.draft).toBeNull();
        expect(isEmptyDraft(readDraft(CHAT))).toBe(true);
    });

    test.each([
        ['another device saves', () => saveElsewhere('Typed there'), 'Typed there'],
        ['a person types here', () => typeHere('Typed here'), 'Typed here']
    ] as const)('still arrives after the list failed once, and one from here still leaves, as soon as %s', async (_when, act, text) => {
        machine.answer('draft.list', () => Promise.reject(new TransportError('internal', 'Not now')));
        start();
        await turnOver();
        machine.answer('draft.list', () => ({ drafts: kept === null ? [] : [kept] }));
        act();
        await pause();
        await turnOver();
        expect(readDraft(CHAT).text).toBe(text);
        expect(kept?.draft?.text).toBe(text);
    });

    test('while a read of the list fails is asked for once more', async () => {
        let reads = 0;
        machine.answer('draft.list', () => {
            reads++;

            if (reads > 1) {
                return { drafts: [kept!] };
            }

            saveElsewhere('Typed there');

            return Promise.reject(new TransportError('internal', 'Not now'));
        });
        start();
        await turnOver();
        await turnOver();
        expect(readDraft(CHAT).text).toBe('Typed there');
        expect(reads).toBe(2);
    });

    test('and a list that keeps failing is not asked for without end', async () => {
        machine.answer('draft.list', () => Promise.reject(new TransportError('internal', 'Not now')));
        start();
        await turnOver();
        await turnOver();
        expect(machine.requests('draft.list').length).toBeLessThanOrEqual(2);
    });

    test('follows what nobody changed here, and is cleared here when it was sent there', async () => {
        start();
        await turnOver();
        typeHere('One');
        await pause();
        saveElsewhere('One two');
        expect(readDraft(CHAT).text).toBe('One two');
        saveElsewhere(null);
        expect(isEmptyDraft(readDraft(CHAT))).toBe(true);
        expect(useDraftSync.getState().arrived[KEY]).toBeUndefined();
    });

    test('never takes a file along that is only here', async () => {
        const attachments = [{ name: 'shot.png', mime: 'image/png', data: 'YQ==' }];
        start();
        await turnOver();
        typeHere('One', { attachments });
        await pause();
        saveElsewhere(null);
        expect(readDraft(CHAT)).toMatchObject({ text: '', attachments });
    });

    test('changes nothing while a person types here, and asks once they pause', async () => {
        start();
        await turnOver();
        typeHere('Skip the mail');
        saveElsewhere('Send a mail');
        expect(readDraft(CHAT).text).toBe('Skip the mail');
        expect(conflict()).toBeUndefined();
        await pause();
        expect(readDraft(CHAT).text).toBe('Skip the mail');
        expect(conflict()).toMatchObject({ device: 'Laptop', draft: { text: 'Send a mail' } });
        expect(saves()).toEqual([]);
        // Typing on beside the question sends nothing either.
        typeHere('Skip the mail for now');
        await pause();
        expect(saves()).toEqual([]);
        expect(conflict()).toBeDefined();
    });

    test('sent there while something else was typed here leaves what is here', async () => {
        saveElsewhere('Old');
        start();
        await turnOver();
        typeHere('Something new');
        saveElsewhere(null);
        await pause();
        expect(readDraft(CHAT).text).toBe('Something new');
        expect(kept?.draft?.text).toBe('Something new');
    });

    test('a change made with the whole draft at once is a change made here', async () => {
        saveElsewhere('Old');
        start();
        await turnOver();
        const { setDraft } = await import('@adecore/agents-react/chat');
        setDraft(CHAT, { ...readDraft(CHAT), text: 'Old #Report ' });
        noteDraftChange(CHAT);
        saveElsewhere('Other');
        await pause();
        expect(readDraft(CHAT).text).toBe('Old #Report ');
        expect(conflict()).toBeDefined();
    });
});

describe('two different drafts', () => {
    beforeEach(async () => {
        saveElsewhere('Send a mail');
        typeHere('Skip the mail');
        start();
        await turnOver();
        expect(conflict()).toBeDefined();
    });

    test.each([
        ['mine', 'Skip the mail'],
        ['theirs', 'Send a mail'],
        ['both', 'Skip the mail\n\nSend a mail']
    ] as const)('choosing %s leaves %j on both devices', async (choice, text) => {
        chooseDraft('studio', CHAT, choice);
        await turnOver();
        expect(readDraft(CHAT).text).toBe(text);
        expect(kept?.draft?.text).toBe(text);
        expect(conflict()).toBeUndefined();
    });

    test('sending the one here brings the other in the composer, so it is not lost', async () => {
        typeHere('');
        jest.advanceTimersByTime(0);
        await turnOver();
        expect(readDraft(CHAT).text).toBe('Send a mail');
        expect(kept?.draft?.text).toBe('Send a mail');
    });
});

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { EMPTY_DRAFT, writeDraft } from '@adecore/agents-react/chat';
import type { StoredDraft } from '@ruimte/contracts';
import { act } from 'react';
import { composerMachine, openComposerPage, type ComposerPage } from '../../testing/chat-page';
import { clickOn, until } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import type { FakeMachine } from '../../testing/fake-machine';
import { chatView } from '../../testing/project-fixtures';

const LEAD = chatView('chat-draft-lead', 'Lead');

let machine: FakeMachine;
let chat: ComposerPage;

function fromLaptop(rev: number, text: string | null, files?: number): StoredDraft {
    return {
        chatId: LEAD.id,
        rev,
        draft: text === null ? null : { text, mentions: [], skills: [], chats: [], references: [] },
        device: 'Laptop',
        ...(files === undefined ? {} : { files })
    };
}

function words() {
    return chat.composer()!.state.doc.toString();
}

function shown() {
    return chat.page.host.textContent ?? '';
}

function tell(draft: StoredDraft) {
    return act(async () => machine.emit('draft.changed', draft));
}

beforeEach(() => {
    localStorage.clear();
    machine = composerMachine();
    machine.answer('draft.set', ({ chatId, draft }) => ({ saved: true, current: { chatId, rev: 100, draft } }));
});

async function open(): Promise<void> {
    chat = await openComposerPage(machine, [LEAD]);
    await until(() => machine.requests('draft.list').length > 0);
}

afterEach(async () => {
    await act(async () => chat.composer()!.dispatch({ changes: { from: 0, to: words().length } }));
    await chat.close();
});

describe('a draft from another device over the composer', () => {
    test('fills an empty composer and says where it was typed and what stayed there', async () => {
        await open();
        await tell(fromLaptop(1, 'Also send a mail', 2));
        expect(words()).toBe('Also send a mail');
        expect(shown()).toContain('Typed on Laptop');
        expect(shown()).toContain('2 files stay there.');
        await chat.type(' today');
        expect(shown()).not.toContain('Typed on Laptop');
    });

    test('asks what to keep while something else stands in it, and joins the two', async () => {
        writeDraft(LEAD.id, { ...EMPTY_DRAFT, text: 'Skip the mail' });
        machine.answer('draft.list', () => ({ drafts: [fromLaptop(1, 'Also send a mail')] }));
        await open();
        await until(() => shown().includes('Two drafts for this chat'));
        expect(words()).toBe('Skip the mail');
        expect(machine.requests('draft.set')).toEqual([]);

        await clickOn(buttonWithText('Keep both'));
        expect(words()).toBe('Skip the mail\n\nAlso send a mail');
        expect(shown()).not.toContain('Two drafts for this chat');
        await until(() => machine.requests('draft.set').length === 1);
        expect(machine.requests('draft.set')[0]).toMatchObject({ baseRev: 1, draft: { text: 'Skip the mail\n\nAlso send a mail' } });
    });
});

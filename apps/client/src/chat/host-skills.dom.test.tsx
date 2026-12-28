import { afterEach, describe, expect, test } from 'bun:test';
import { REQUEST_SCHEMAS, type RequestType } from '@ruimte/contracts';
import { act } from 'react';
import { composerMachine, openComposerPage, type ComposerPage } from '../../testing/chat-page';
import { pressKey, until } from '../../testing/dom';
import { menuItem } from '../../testing/dom-helpers';
import type { FakeMachine } from '../../testing/fake-machine';
import { chatView } from '../../testing/project-fixtures';

const DESIGN = { name: 'ruimte-design', title: 'design', description: 'Designs pages beside the chat.' };

let machine: FakeMachine;
let chat: ComposerPage;

afterEach(async () => {
    await chat.close();
});

async function open(id: string, answersSkills: boolean): Promise<void> {
    machine = composerMachine();
    machine.answer('skill.list', () => ({ skills: [DESIGN] }));

    if (!answersSkills) {
        machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'skill.list'));
    }

    chat = await openComposerPage(machine, [chatView(id, 'Lead')]);
}

describe('a skill the machine ships, after $ in the composer', () => {
    test('shows as design, and picking and sending it puts its name in the text', async () => {
        await open('chat-host-skill', true);
        await until(() => machine.requests('skill.list').length > 0);
        await chat.type('Make a page, $des');
        await until(() => menuItem('design', 'option') !== null);
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await pressKey(chat.composer()!.contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);

        expect(machine.requests('chat.send')[0]!.text).toContain('$ruimte-design');
    });

    test('is not offered by a machine that ships none, which is never asked', async () => {
        await open('chat-host-skill-older', false);
        await chat.type('Make a page, $des');
        await act(async () => {
            await Promise.resolve();
        });

        expect(menuItem('design', 'option')).toBeNull();
        expect(machine.requests('skill.list')).toEqual([]);
    });
});

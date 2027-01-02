import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ComputerApproval, SecretRequest } from '@ruimte/contracts';
import { act } from 'react';
import { useComputer } from '@/computer/computer';
import { useCardPrompts } from '@/prompts/use-card-prompts';
import { useSecrets } from '@/secrets/secrets';
import { currentEndpointId } from '@/state/current-endpoint';
import { useTasks } from '@/state/tasks';
import { composerMachine, openComposerPage, type ComposerPage } from '../../testing/chat-page';
import { clickOn, mount, until } from '../../testing/dom';
import { buttonWithText, typeInto } from '../../testing/dom-helpers';
import type { FakeMachine } from '../../testing/fake-machine';
import { chatView } from '../../testing/project-fixtures';
import { taskOf } from '../../testing/task';

const SECRET: SecretRequest = {
    requestId: 'secret-1',
    nodeId: 'helper',
    projectId: 'project',
    delivery: 'file',
    label: 'Linear key',
    reason: 'To read the roadmap',
    replaces: false,
    createdAt: 1,
    expiresAt: 9_999_999_999_999
};

let machine: FakeMachine;
let open: ComposerPage | null = null;

beforeEach(() => {
    machine = composerMachine();
    machine.answer('secret.save', () => ({ accepted: true }));
});

afterEach(async () => {
    await open?.close();
    open = null;
});

describe('the cards of an agent a chat delegated to', () => {
    test('a secret a hidden sub-agent still asks for after its turn is answered in the chat that opened it', async () => {
        open = await openComposerPage(machine, [chatView('lead', 'Roadmap')]);
        const endpointId = currentEndpointId();

        await act(async () => {
            useTasks.getState().putTask(endpointId, taskOf('build', { title: 'Build the roadmap', status: 'done' }));
            useSecrets.getState().setProposals(endpointId, [SECRET]);
        });

        await until(() => document.querySelector('.prompt-card') !== null);
        const card = document.querySelector<HTMLElement>('.prompt-card')!;

        expect(card.textContent).toContain('Linear key');
        expect(card.textContent).toContain('Build the roadmap');

        await typeInto(card.querySelector<HTMLInputElement>('input[type="password"]')!, 'lin_api_1');
        await clickOn(buttonWithText('Save securely', card));
        await until(() => machine.requests('secret.save').length === 1);

        expect(machine.requests('secret.save')[0]).toMatchObject({ requestId: 'secret-1', value: 'lin_api_1' });
    });

    test('a sub-agent on another machine brings its secret along, but not a card only that machine can answer', async () => {
        const approval: ComputerApproval = {
            requestId: 'computer-1',
            nodeId: 'helper',
            surface: 'chat',
            nodeTitle: null,
            projectId: 'project',
            projectName: null,
            app: { name: 'Mail', bundleId: 'com.apple.mail' },
            command: 'state',
            createdAt: 1,
            expiresAt: 9_999_999_999_999
        };

        useTasks.getState().putTask('here', taskOf('build', { machine: 'there' }));
        useSecrets.getState().setProposals('there', [SECRET]);
        useComputer.getState().setApprovals('there', [approval]);

        function Probe() {
            return <output>{useCardPrompts('here', 'lead').map((prompt) => prompt.id)}</output>;
        }

        const page = mount();
        await page.render(<Probe />);

        expect(page.host.textContent).toBe('secret:helper:secret-1');
        await page.unmount();
    });
});

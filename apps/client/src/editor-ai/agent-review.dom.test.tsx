import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { ProvenanceRun } from '@ruimte/contracts';
import { act } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { useReviewFocus } from '@/state/review-focus';
import { useSettings } from '@/state/settings';
import { useTasks } from '@/state/tasks';
import { textDrafts } from '@/state/text-drafts';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { buttonWithText } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { taskOf } from '../../testing/task';

const VIEW = { kind: 'file', id: 'greet-view', name: 'greet.ts', path: 'greet.ts' };
const PATH = '/work/atlas/greet.ts';
const TEXT = 'export function greet(name) {\n    return "hi " + name;\n}\n';

/* Claude rewrote the line that greets, in the first turn of its chat. */
const RUN: ProvenanceRun = {
    id: 'run-1',
    chatId: 'chat-writer',
    turnId: 'turn-1',
    turn: 1,
    provider: 'claude',
    at: 1,
    promptExcerpt: 'say hi',
    start: 2,
    end: 2,
    before: ['    return "hello " + name;'],
    review: 'pending',
    via: 'tool'
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let previousMode: ReturnType<typeof useSettings.getState>['aiAgentChanges'];

function input(): HTMLTextAreaElement | null {
    return page.host.querySelector('textarea');
}

async function openReview(): Promise<void> {
    await page.renderApp();
    await until(() => input() !== null);
    await act(async () => input()!.focus());
    await until(() => buttonWithText('Keep', page.host) !== null);
}

beforeEach(async () => {
    previousMode = useSettings.getState().aiAgentChanges;
    useSettings.setState({ aiAgentChanges: 'review' });
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [claudeProvider()] }) as never);
    machine.answer('fs.read', () => ({ kind: 'text', text: TEXT, encoding: 'utf-8', size: TEXT.length, mtime: 1, language: 'typescript' }) as never);
    machine.answer('provenance.read', () => ({ mtime: 1, lines: 3, runs: [RUN] }));
    machine.answer('provenance.review', ({ runIds }) => ({ updated: runIds.length }));
    workspace = await openFakeWorkspace(machine, { views: [VIEW] } as never, { activeViewId: VIEW.id, views: {} });
    page = mount();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    useTasks.setState({ byEndpoint: {} });
    useSettings.setState({ aiAgentChanges: previousMode });
    useReviewFocus.setState({ onlyChanges: false });
    // An unsaved draft outlives the window that drew it, and the next test opens the same file.
    textDrafts.discard('fake-machine', PATH);
});

describe('reviewing what an agent wrote in a file', () => {
    test('names the change and who made it', async () => {
        await openReview();

        expect(page.host.textContent).toContain('Turn 1 in Claude Code changed 1 place');
        expect(buttonWithText('Undo', page.host)).not.toBeNull();
    });

    test('the bar switches between every line and only the changes, and remembers the choice', async () => {
        await openReview();
        const toggle = (): HTMLButtonElement => page.host.querySelector<HTMLButtonElement>('button[aria-label="Show only the changes"]')!;

        expect(toggle().getAttribute('aria-pressed')).toBe('false');

        await clickOn(toggle());

        expect(toggle().getAttribute('aria-pressed')).toBe('true');
        expect(useReviewFocus.getState().onlyChanges).toBe(true);

        await clickOn(toggle());

        expect(toggle().getAttribute('aria-pressed')).toBe('false');
        expect(useReviewFocus.getState().onlyChanges).toBe(false);
    });

    test('Keep marks the change kept on the machine and leaves the text alone', async () => {
        await openReview();

        await clickOn(buttonWithText('Keep', page.host));
        await until(() => machine.requests('provenance.review').length > 0);

        expect(machine.requests('provenance.review')).toEqual([{ projectId: 'project-atlas', path: PATH, runIds: ['run-1'], state: 'kept' }]);
        expect(input()!.value).toBe(TEXT);
    });

    test('an agent in no view keeps its Comment button and opens from the bar', async () => {
        const endpointId = useEndpoints.getState().activeId;
        useTasks.getState().putTask(endpointId, taskOf('task-1', { projectId: 'project-atlas', childId: RUN.chatId, title: 'Write the greeting' }));
        useChats.getState().status(endpointKey(endpointId, RUN.chatId), chatInfoOf(RUN.chatId));
        await openReview();
        expect(buttonWithText('Comment', page.host)).not.toBeNull();

        await clickOn(buttonWithText('Open chat', page.host));
        await until(() => document.querySelector('[role="dialog"]')?.textContent?.includes('Write the greeting') === true);
    });

    test('Undo puts back the lines the agent replaced and marks the change undone', async () => {
        await openReview();

        await clickOn(buttonWithText('Undo', page.host));
        await until(() => machine.requests('provenance.review').length > 0);

        expect(machine.requests('provenance.review')).toEqual([{ projectId: 'project-atlas', path: PATH, runIds: ['run-1'], state: 'undone' }]);
        expect(input()!.value).toBe('export function greet(name) {\n    return "hello " + name;\n}\n');
    });
});

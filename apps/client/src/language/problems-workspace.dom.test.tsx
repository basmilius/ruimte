import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { useUi } from '@/state/ui';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { everything, menuItemNamed } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const PROJECT_ID = 'project-atlas';
const STATUS = {
    server: 'typescript',
    state: 'ready' as const,
    version: '5.0.0',
    documents: 0,
    capabilities: { diagnosticProvider: { workspaceDiagnostics: true } }
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function checkButton(): HTMLElement | null {
    return document.querySelector('button[aria-label="Check whole project"]');
}

beforeEach(async () => {
    machine = new FakeMachine();
    machine.answer('language.status', () => ({ servers: [STATUS] }));
    machine.answer('language.workspaceProblems', () => ({ servers: ['typescript'], files: 1 }));
    workspace = await openFakeWorkspace(machine, { views: [] } as never, { activeViewId: null, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await act(async () => useUi.getState().setPanel({ open: false, kind: 'problems' }));
    await page.unmount();
    workspace.close();
});

async function openPanel(): Promise<void> {
    await act(async () => useUi.getState().setPanel({ open: true, kind: 'problems' }));
}

describe('the problems panel', () => {
    test('checks the whole project on a press and lists a file nobody has open', async () => {
        await openPanel();
        await until(() => checkButton() !== null);

        expect(everything()).toContain('No problems in the open files.');

        await clickOn(checkButton());
        await act(async () => {
            machine.emit('language.diagnostics', {
                projectId: PROJECT_ID,
                path: 'src/closed.ts',
                server: 'typescript',
                diagnostics: [{ range: { start: { line: 2, character: 0 }, end: { line: 2, character: 4 } }, severity: 1, message: 'Cannot find name nope' }]
            });
        });
        await until(() => everything().includes('Cannot find name nope'));

        expect(machine.requests('language.workspaceProblems')).toEqual([{ projectId: PROJECT_ID }]);
        expect(everything()).toContain('closed.ts');
    });

    test('asks the machine for what extensions reported, and lists it with the name of its source', async () => {
        machine.answer('language.reportedProblems', () => ({}));
        await openPanel();
        await until(() => machine.requests('language.reportedProblems').length > 0);

        expect(machine.requests('language.reportedProblems')[0]).toEqual({ projectId: PROJECT_ID });

        await act(async () => {
            machine.emit('language.diagnostics', {
                projectId: PROJECT_ID,
                path: 'src/app.ts',
                server: 'dev.lintel/rules',
                diagnostics: [
                    {
                        range: { start: { line: 1, character: 3 }, end: { line: 1, character: 7 } },
                        severity: 3,
                        message: 'A TODO is left here',
                        source: 'Lintel',
                        code: 'marker'
                    }
                ]
            });
        });
        await until(() => everything().includes('A TODO is left here'));

        expect(everything()).toContain('app.ts');
        expect(everything()).toContain('Lintel');
    });

    test('counts every problem of a long list and draws the rest once a person scrolls to it', async () => {
        await openPanel();
        await until(() => checkButton() !== null);
        await act(async () => {
            for (let i = 0; i < 250; i++) {
                machine.emit('language.diagnostics', {
                    projectId: PROJECT_ID,
                    path: `src/file-${String(i).padStart(3, '0')}.ts`,
                    server: 'typescript',
                    diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, severity: 1, message: `Problem ${i}` }]
                });
            }
        });
        await until(() => everything().includes('Problem 199'));

        expect(document.querySelector('[aria-label="250 errors"]')).not.toBeNull();
        expect(everything()).not.toContain('Problem 200');

        await act(async () => {
            const list = [...document.querySelectorAll('.ade-scroll-viewport')].find((viewport) => viewport.textContent?.includes('Problem 199'))!;
            list.dispatchEvent(new Event('scroll'));
        });

        expect(everything()).toContain('Problem 249');
    });

    test('adds a problem to a chat from its menu, with the file and the line', async () => {
        await openPanel();
        await until(() => checkButton() !== null);
        await act(async () => {
            machine.emit('language.diagnostics', {
                projectId: PROJECT_ID,
                path: 'src/closed.ts',
                server: 'typescript',
                diagnostics: [
                    { range: { start: { line: 2, character: 4 }, end: { line: 2, character: 8 } }, severity: 1, code: 2304, message: 'Cannot find name nope' }
                ]
            });
        });
        await until(() => everything().includes('Cannot find name nope'));

        const row = [...document.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes('Cannot find name nope'))!;
        await act(async () => {
            row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40, button: 2 }));
        });
        await until(() => menuItemNamed('Add to chat') !== null);
        await clickOn(menuItemNamed('Add to chat'));
        await until(() => useChatChooser.getState().request !== null);

        const { offer } = useChatChooser.getState().request!;
        useChatChooser.getState().close();
        expect(offer.block).toStartWith('Problem in src/closed.ts:3:5\n```\nCannot find name nope\n');
        expect(offer.label).toBe('closed.ts:3:5');
        expect(offer.source).toMatchObject({ path: expect.stringMatching(/\/src\/closed\.ts$/) });
    });

    test('offers no check while no server reports for the whole project', async () => {
        machine.answer('language.status', () => ({ servers: [{ ...STATUS, capabilities: {} }] }));
        await openPanel();
        await until(() => everything().includes('No problems in the open files.'));

        expect(checkButton()).toBeNull();
    });
});

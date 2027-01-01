import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { PROMPT_SAMPLES } from '@adecore/agents-react/testing';
import { compileUiBlock } from '@adecore/intelligent-ui';
import { formatClock } from '@adecore/ui/format';
import {
    REQUEST_SCHEMAS,
    zonedTime,
    type ArtifactSummary,
    type ChatInfo,
    type ChatItem,
    type RequestType,
    type RoutineEntry,
    type RoutineRun
} from '@ruimte/contracts';
import { act } from 'react';
import { z } from 'zod';
import { useArtifacts } from '@/output/artifacts';
import { usePulsarAccount } from '@/pulsar/account';
import { closeRoutineForm } from '@/routines/form-state';
import { useEndpoints } from '@/state/endpoints';
import { markForgotten, unmarkForgotten } from '@/state/forgotten-machines';
import { useHome } from '@/state/home';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { usePulsarMachines } from '@/state/pulsar-machines';
import { useRoutineLists } from '@/state/routine-lists';
import { leaveRoutines, showRoutine, useRoutinesStage } from '@/state/routines-stage';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { dropMachine, showStart } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, layOutChat, mount, until, type Mounted } from '../../testing/dom';
import { button, buttonWithText, installDesktop, removeDesktop, typeInto } from '../../testing/dom-helpers';
import { remoteEndpoint } from '../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { machineBridge } from '../../testing/machine-bridge';
import { chatView, projectSummary } from '../../testing/project-fixtures';
import { AMS, NOW, routineEntry, routineRun } from '../../testing/routine-fixtures';
import { useHomeOutput } from './output-panel';

const STUDIO = 'both-studio';
const ATTIC = 'both-attic';
const CELLAR = 'both-cellar';
const ATLAS = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const BOREALIS = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const NEW_YORK = 'America/New_York';
// Ahead of both machines, so late in the evening on Attic is the next day here.
const HERE = 'Asia/Tokyo';
const HOUR = 60 * 60 * 1000;
const ALL_REQUESTS = Object.keys(REQUEST_SCHEMAS) as RequestType[];

let page: Mounted;
let studio: FakeMachine;
let attic: FakeMachine;
let release: Array<() => void>;
let studioRoutines: RoutineEntry[];
let atticRoutines: RoutineEntry[];
let timeZone: string | undefined;

function text(): string {
    return document.body.textContent ?? '';
}

function saved(artifactId: string, title: string, project: typeof ATLAS, createdAt: number): ArtifactSummary {
    return {
        artifactId,
        projectId: project.projectId,
        projectName: project.name,
        title,
        kind: 'report',
        createdAt,
        latest: {
            versionId: `${artifactId}-v1`,
            number: 1,
            createdAt,
            files: [{ name: 'report.md', mime: 'text/markdown', size: 10, sha256: artifactId }],
            bytes: 10,
            provenance: { maker: 'agent', machineId: 'mac' },
            copiedTo: []
        },
        versionCount: 1,
        totalBytes: 10
    };
}

function machineWith(project: typeof ATLAS): FakeMachine {
    const machine = new FakeMachine();
    machine.answer('project.list', () => ({ projects: [project] }));
    machine.answer('project.open', () => ({
        summary: project,
        document: { version: 3 as const, rev: 1, name: project.name, color: project.color, views: [chatView('chat', 'Chat')] },
        local: { activeViewId: 'chat', views: {} }
    }));

    return machine;
}

function addMachine(machine: FakeMachine, id: string, label: string, project: typeof ATLAS): void {
    useEndpoints.getState().add(remoteEndpoint(id, label));
    useProjectList.getState().setProjects(id, [project]);
    const disconnect = connectFakeMachine(machine, id);
    release.push(() => {
        dropMachine(id);
        disconnect();
        useProjectList.getState().forgetProjects(id);
    });
}

function listCellar(brokerUrl: string | null): void {
    usePulsarMachines.setState({ machines: [{ id: CELLAR, name: 'Cellar', icon: null, publicKey: 'C'.repeat(43), brokerUrl, lastSeenAt: null }] });
}

/* A machine the account lists without a broker, so this client has no way to reach it and no row for it. */
function listUnreachable(): void {
    usePulsarAccount.setState({ status: 'signed-in' });
    listCellar(null);
    release.push(() => {
        usePulsarAccount.setState({ status: 'loading' });
        usePulsarMachines.setState({ machines: null });
        unmarkForgotten(CELLAR);
    });
}

function rows(): string[] {
    return ['Old plan', 'Attic report', 'New plan']
        .map((title) => ({ title, at: text().indexOf(title) }))
        .filter(({ at }) => at >= 0)
        .sort((left, right) => left.at - right.at)
        .map(({ title }) => title);
}

function row(title: string): HTMLElement {
    return [...page.host.querySelectorAll<HTMLElement>('button')].find((entry) => entry.textContent?.includes(title))!;
}

function dialog(name: string): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((entry) => entry.textContent?.includes(name)) ?? null;
}

function choice(label: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`form [aria-label="${label}"][role="combobox"]`);
}

function newForm(): HTMLElement | null {
    return document.querySelector<HTMLElement>('form[aria-label="New routine"]');
}

async function openOutput(): Promise<void> {
    await until(() => button('Output') !== null);
    await clickOn(button('Output'));
    await until(() => rows().length === 3);
}

function outputPanel(): string {
    return page.host.querySelector('[data-surface="panel"]')?.textContent ?? '';
}

async function openRoutines(): Promise<void> {
    await until(() => document.querySelector('button[aria-label^="Routines"]') !== null);
    await clickOn(document.querySelector('button[aria-label^="Routines"]'));
    await until(() => dialog('Week 43') !== null);
}

beforeEach(async () => {
    setSystemTime(NOW);
    timeZone = process.env.TZ;
    process.env.TZ = HERE;
    release = [];
    studioRoutines = [];
    atticRoutines = [];
    installDesktop({ machine: machineBridge('none') });
    useWindow.getState().setBooting(false);
    useHome.setState({ machine: STUDIO, folded: {} });
    studio = machineWith(ATLAS);
    attic = machineWith(BOREALIS);
    studio.answer('artifact.list', () => ({ artifacts: [saved('old', 'Old plan', ATLAS, NOW - 3 * HOUR), saved('new', 'New plan', ATLAS, NOW - HOUR)] }));
    attic.answer('artifact.list', () => ({ artifacts: [saved('report', 'Attic report', BOREALIS, NOW - 2 * HOUR)] }));
    studio.answer('routine.list', () => ({ routines: studioRoutines, revs: { [ATLAS.projectId]: 3 }, timeZone: AMS }));
    attic.answer('routine.list', () => ({ routines: atticRoutines, revs: { [BOREALIS.projectId]: 7 }, timeZone: NEW_YORK }));
    addMachine(studio, STUDIO, 'Studio', ATLAS);
    addMachine(attic, ATTIC, 'Attic', BOREALIS);
    page = mount();
});

afterEach(async () => {
    await act(async () => {
        closeRoutineForm();
        leaveRoutines();
        useUi.getState().setSettings({ open: false, target: null });
    });
    await page.unmount();
    showStart();

    for (const undo of release) {
        undo();
    }

    useHomeOutput.setState({ open: false });
    useArtifacts.setState({ lists: {} });
    useRoutineLists.setState({ lists: {} });
    useRoutinesStage.setState({ open: false, week: 0, routine: null, runId: null });
    useHome.setState({ machine: null, folded: {}, chats: {} });
    removeDesktop();
    setSystemTime();

    if (timeZone === undefined) {
        delete process.env.TZ;
    } else {
        process.env.TZ = timeZone;
    }
});

describe('Output of every machine', () => {
    test('stands in one list by date, with the machine of each row', async () => {
        await page.renderApp();
        await openOutput();

        expect(rows()).toEqual(['New plan', 'Attic report', 'Old plan']);
        expect(row('Attic report').textContent).toContain('Attic');
        expect(row('New plan').textContent).toContain('Studio');
    });

    test('names a machine that is away and leaves its rows out, and brings them back with it', async () => {
        await page.renderApp();
        await openOutput();
        expect(outputPanel()).not.toContain('Not connected');

        await act(async () => attic.blink());
        expect(rows()).toHaveLength(3);

        await act(async () => attic.lose());
        await until(() => outputPanel().includes('Attic: Not connected'));
        expect(outputPanel()).not.toContain('Attic report');
        expect(outputPanel()).toContain('New plan');

        await act(async () => studio.lose());
        await until(() => outputPanel().includes('Studio: Not connected'));
        expect(outputPanel()).not.toContain('Nothing saved yet');

        await act(async () => attic.reopen());
        await until(() => outputPanel().includes('Attic report'));
        expect(outputPanel()).not.toContain('Attic: Not connected');
    });

    test('tries a machine that is away when Home opens, and not again for a change of its row', async () => {
        attic.lose();
        await page.renderApp();
        await until(() => attic.retries.length > 0);
        expect(attic.retries).toEqual(['person']);

        await act(async () => {
            useEndpoints.setState(({ endpoints }) => ({ endpoints: endpoints.map((row) => (row.id === ATTIC ? { ...row, needsStatement: true } : row)) }));
        });
        expect(attic.retries).toEqual(['person']);
    });

    test('names a machine that needs an update for it', async () => {
        attic.answersOnly(ALL_REQUESTS.filter((type) => type !== 'artifact.list'));
        await page.renderApp();
        await until(() => button('Output') !== null);
        await clickOn(button('Output'));
        await until(() => text().includes('Attic: Needs an update'));
        expect(rows()).toEqual(['New plan', 'Old plan']);
    });

    test('names a machine of the account that cannot be reached, until a person forgets it', async () => {
        listUnreachable();
        await page.renderApp();
        await openOutput();
        await until(() => outputPanel().includes('Cellar: Not connected'));

        await act(async () => markForgotten(CELLAR));
        expect(outputPanel()).not.toContain('Cellar');
    });

    test('opens a machine of the account once it can be reached, and names it again while it is away', async () => {
        const cellar = machineWith(ATLAS);
        cellar.answer('artifact.list', () => ({ artifacts: [saved('cellar', 'Cellar report', ATLAS, NOW - HOUR)] }));
        addMachine(cellar, CELLAR, 'Cellar', ATLAS);
        useEndpoints.getState().remove(CELLAR);
        listUnreachable();
        await page.renderApp();
        await openOutput();
        await until(() => outputPanel().includes('Cellar: Not connected'));

        await act(async () => listCellar('wss://broker.ruimte.app'));
        await until(() => outputPanel().includes('Cellar report'));
        expect(outputPanel()).not.toContain('Cellar: Not connected');

        await act(async () => cellar.lose());
        await until(() => outputPanel().includes('Cellar: Not connected'));
    });

    test('does not keep loading for a machine that could be reached but did not answer', async () => {
        const cellar = machineWith(ATLAS);
        cellar.lose();
        addMachine(cellar, CELLAR, 'Cellar', ATLAS);
        useEndpoints.getState().remove(CELLAR);
        studio.answer('artifact.list', () => ({ artifacts: [] }));
        attic.answer('artifact.list', () => ({ artifacts: [] }));
        listUnreachable();
        await page.renderApp();
        await until(() => button('Output') !== null);
        await clickOn(button('Output'));
        await until(() => outputPanel().includes('Nothing saved yet'));

        await act(async () => listCellar('wss://broker.ruimte.app'));
        await until(() => useEndpoints.getState().endpoints.some(({ id }) => id === CELLAR));
        await until(() => outputPanel().includes('Cellar: Not connected'));
        expect(outputPanel()).toContain('Nothing saved yet');
    });

    test('a row opens its project on the machine that keeps it', async () => {
        await page.renderApp();
        await openOutput();
        await clickOn(row('Attic report'));
        await until(() => useProject.getState().current?.projectId === BOREALIS.projectId);

        expect(useProject.getState().currentEndpointId).toBe(ATTIC);
        expect(studio.requests('project.open')).toHaveLength(0);
    });

    test('storage has a line per machine, which opens that machine', async () => {
        await page.renderApp();
        await openOutput();
        expect(text()).toContain('Studio: 2 shown, 20 B');
        expect(text()).toContain('Attic: 1 shown, 10 B');

        await clickOn(button('Storage of Attic'));
        const settingsRow = (): HTMLElement | null => document.querySelector('[data-settings-row="machines.machine.storage.output"]');
        await until(() => settingsRow() !== null);

        expect(settingsRow()!.textContent).toContain('Attic');
        // The row takes the target, which clears it once it was lit.
        expect(useUi.getState().settings.target).toBe('machines.machine.storage.output');
        expect(settingsRow()!.className).toContain('bg-accent-soft');
    });

    test('nothing is called empty while a machine may still answer', async () => {
        studio.answer('artifact.list', () => ({ artifacts: [] }));
        attic.answer('artifact.list', () => new Promise(() => undefined));
        await page.renderApp();
        await until(() => button('Output') !== null);
        await clickOn(button('Output'));
        await until(() => outputPanel().includes('Loading'));

        expect(outputPanel()).not.toContain('Nothing saved yet');
    });

    test('selecting can be left after the last machine that removes several went away', async () => {
        studio.answersOnly(ALL_REQUESTS.filter((type) => type !== 'artifact.removeMany'));
        await page.renderApp();
        await openOutput();
        await clickOn(button('Select'));
        await clickOn(row('New plan'));
        await act(async () => attic.lose());
        await until(() => rows().length === 2);
        await clickOn(button('Select'));

        expect(text()).not.toContain('1 selected');
        expect(row('New plan').getAttribute('aria-pressed')).toBeNull();
    });

    test('Remove goes to each machine, and what one refuses stays selected with the reason', async () => {
        studio.answer('artifact.removeMany', () => ({ artifacts: 2, removed: 2, freedBytes: 20 }));
        attic.answer('artifact.removeMany', () => {
            throw new TransportError('disk', 'The disk is read-only');
        });
        await page.renderApp();
        await openOutput();
        await clickOn(button('Select'));
        await clickOn(buttonWithText('Select all'));
        await clickOn(buttonWithText('Remove…'));
        await until(() => dialog('Remove 3 items?') !== null);
        expect(dialog('Remove 3 items?')!.textContent).toContain('from Studio, Attic for good');
        await clickOn(buttonWithText('Remove', dialog('Remove 3 items?')!));
        await until(() => dialog('Remove 3 items?') === null);

        expect(studio.requests('artifact.removeMany').map(({ artifactIds }) => artifactIds.toSorted())).toEqual([['new', 'old']]);
        expect(attic.requests('artifact.removeMany')).toEqual([{ artifactIds: ['report'] }]);
        expect(text()).toContain('Attic: The disk is read-only');
        expect(text()).toContain('1 selected');
        expect(row('Attic report').getAttribute('aria-pressed')).toBe('true');

        await clickOn(row('Attic report'));
        expect(text()).not.toContain('Attic: The disk is read-only');
    });
});

describe('the run of a routine on another machine than the one that keeps Home', () => {
    const layoutObserver = globalThis.IntersectionObserver;
    let restoreLayout: () => void;

    beforeEach(() => {
        restoreLayout = layOutChat();
        // Nothing is laid out here, so no block ever scrolls into view; without an observer each counts as in view.
        Reflect.deleteProperty(globalThis, 'IntersectionObserver');
        useEndpoints.getState().setActive(STUDIO);
    });

    afterEach(() => {
        restoreLayout();
        globalThis.IntersectionObserver = layoutObserver;
    });

    async function openRun(items: ChatItem[], info: Partial<ChatInfo> = {}): Promise<HTMLElement> {
        const run = routineRun('fri', 23, { state: 'running', routineId: 'backup', projectId: BOREALIS.projectId, chatId: 'chat-run' });
        atticRoutines = [routineEntry('backup', 'Nightly backup', { projectId: BOREALIS.projectId, projectName: BOREALIS.name, runs: [run] })];
        attic.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId, info), items }));
        await page.renderApp();
        await openRoutines();
        await act(async () => showRoutine({ endpointId: ATTIC, projectId: BOREALIS.projectId, routineId: 'backup' }, 'fri'));
        await until(() => document.querySelector('[role="dialog"] .chat-column .cm-content, [role="dialog"] .chat-column [role="group"]') !== null);

        return document.querySelector<HTMLElement>('[role="dialog"] .chat-column')!;
    }

    function sample(label: string): ChatItem {
        return { ...(PROMPT_SAMPLES.find((entry) => entry.label === label)!.items[0] as ChatItem), createdAt: 1 };
    }

    function replyWith(source: string): ChatItem {
        const words = `\`\`\`ruimte-ui\n${source}\n\`\`\``;
        const block = compileUiBlock(source, { id: 'block', final: true, querySchemas: { 'git.status': z.object({}) } });

        return {
            kind: 'assistant',
            id: 'said',
            turnId: 'turn',
            createdAt: 1,
            text: words,
            streaming: false,
            ui: [{ ...block, revision: '1', start: 0, end: words.length }]
        } as unknown as ChatItem;
    }

    async function lands(type: RequestType, payload: Record<string, unknown>): Promise<void> {
        await until(() => attic.requests(type).length === 1);
        expect(attic.requests(type)[0]).toMatchObject({ chatId: 'chat-run', ...payload });
        expect(studio.requests(type)).toEqual([]);
    }

    test('has its permission answered there', async () => {
        const chat = await openRun([sample('Permission · Command')], { status: 'needs-you' });
        await until(() => buttonWithText('Allow', chat) !== null);
        await clickOn(buttonWithText('Allow', chat));
        await lands('chat.approve', { decision: 'allow' });
    });

    test('has its question answered there', async () => {
        const chat = await openRun([sample('Question · Single choice')], { status: 'needs-you' });
        await until(() => chat.querySelector('[role="radio"]') !== null);
        await clickOn(chat.querySelector('[role="radio"]'));
        await clickOn(buttonWithText('Answer', chat));
        await lands('chat.answer', {});
    });

    test('is stopped there', async () => {
        const chat = await openRun([], { status: 'running', running: true, activeTurnId: 'turn' });
        await until(() => chat.querySelector('button[aria-label^="Stop"]') !== null);
        await clickOn(chat.querySelector('button[aria-label^="Stop"]'));
        await lands('chat.cancel', {});
    });

    test('has a choice in a reply sent there', async () => {
        attic.answer('chat.uiChoice', () => ({ queued: false, turnId: 'next' }));
        const chat = await openRun([replyWith('<Choices><Choice>Ship it</Choice><Choice>Hold it</Choice></Choices>')]);
        await until(() => buttonWithText('Ship it', chat) !== null);
        await clickOn(buttonWithText('Ship it', chat));
        await lands('chat.uiChoice', { blockId: 'block' });
    });

    test('says in the words of its machine why a block cannot be read', async () => {
        attic.answer('ui.query', () => ({ state: 'refused' as const, readAt: 1, code: 'refused-query', reason: 'Open this project first.' }));
        const chat = await openRun([replyWith('$git = @Query("git.status", {})\n<Summary>{$git.branch}</Summary>')]);
        await until(() => chat.textContent!.includes('Open this project first.'));
        expect(studio.requests('ui.query')).toEqual([]);
    });

    test('does not ask an older machine for what a background command wrote', async () => {
        attic.answersOnly(ALL_REQUESTS.filter((type) => type !== 'chat.backgroundOutput'));
        const chat = await openRun([], {
            background: [{ id: 'watch', kind: 'shell', command: 'bun run watch', description: '', startedAt: 1 }] as unknown as ChatInfo['background']
        });
        await until(() => buttonWithText('1 shell', chat) !== null);
        await clickOn(buttonWithText('1 shell', chat));
        await until(() => button('Show output of bun run watch') !== null);
        await clickOn(button('Show output of bun run watch'));
        await until(() => text().includes('to see what this command wrote'));

        expect(attic.requests('chat.backgroundOutput')).toEqual([]);
    });

    test('has what a background command wrote read there', async () => {
        attic.answer('chat.backgroundOutput', () => ({ output: 'watching for changes', size: 20, truncated: false, ended: false }));
        const chat = await openRun([], {
            background: [{ id: 'watch', kind: 'shell', command: 'bun run watch', description: '', startedAt: 1 }] as unknown as ChatInfo['background']
        });
        await until(() => buttonWithText('1 shell', chat) !== null);
        await clickOn(buttonWithText('1 shell', chat));
        await until(() => button('Show output of bun run watch') !== null);
        await clickOn(button('Show output of bun run watch'));
        await until(() => text().includes('watching for changes'));

        expect(studio.requests('chat.backgroundOutput')).toEqual([]);
    });

    test('keeps its composer while the machine that keeps Home is away', async () => {
        const chat = await openRun([]);
        const editable = (): string | null | undefined => chat.querySelector('.cm-content')?.getAttribute('contenteditable');
        await until(() => editable() === 'true');
        await act(async () => studio.lose());
        expect(editable()).toBe('true');
        expect(chat.textContent).not.toContain('Not connected');

        await act(async () => attic.lose());
        await until(() => editable() !== 'true');
    });
});

describe('Routines of every machine', () => {
    const morning = (runs: RoutineRun[] = []): RoutineEntry => routineEntry('morning', 'Morning summary', { runs });
    const away = (patch: Partial<RoutineEntry> = {}): RoutineEntry =>
        routineEntry('backup', 'Nightly backup', { projectId: BOREALIS.projectId, projectName: BOREALIS.name, ...patch });

    test('the week is drawn on the clock of this device, whatever the clock of a machine says', async () => {
        const night = zonedTime(2026, 10, 22, 23, 0, NEW_YORK);
        studioRoutines = [morning([routineRun('fri', 23, { state: 'done' })])];
        atticRoutines = [away({ runs: [routineRun('late', 22, { state: 'done', routineId: 'backup', due: night, at: night, endedAt: night + 180_000 })] })];
        await page.renderApp();
        await openRoutines();
        const cell = (routine: string, day: number): string =>
            document.querySelectorAll(`[data-routine="${routine}"] [role="gridcell"]`)[day]?.textContent ?? '';
        await until(() => document.querySelector('[data-routine="backup"]') !== null);

        expect(cell('morning', 4)).toContain(formatClock(zonedTime(2026, 10, 23, 9, 0, AMS), HERE));
        expect(cell('backup', 3)).toBe('');
        expect(cell('backup', 4)).toContain(formatClock(night, HERE));
        expect(document.querySelector('[data-routine="backup"]')!.textContent).toContain('(Attic time)');
    });

    test('a time to come follows the clock of its machine', async () => {
        atticRoutines = [away({ next: null })];
        await page.renderApp();
        await openRoutines();
        await clickOn(button('Next week'));
        await until(() => document.querySelector('[data-routine="backup"] [data-look="next"]') !== null);

        const monday = document.querySelector('[data-routine="backup"] [role="gridcell"]')!;
        expect(monday.textContent).toContain(formatClock(zonedTime(2026, 10, 26, 9, 0, NEW_YORK), HERE));
    });

    test('the dot counts every machine, and a machine that is away is named', async () => {
        studioRoutines = [morning([routineRun('fri', 23, { state: 'needs-you' })])];
        atticRoutines = [away({ approved: false, held: 'outside' })];
        await page.renderApp();
        await until(() => button('Routines, 2 need you') !== null);
        await openRoutines();
        expect(dialog('Week 43')!.textContent).toContain('Nightly backup');

        await act(async () => attic.lose());
        await until(() => dialog('Week 43')!.textContent!.includes('Attic: Not connected'));
        expect(dialog('Week 43')!.textContent).not.toContain('Nightly backup');
        expect(dialog('Week 43')!.textContent).toContain('Morning summary');
    });

    test('what a person does to a routine goes to its machine', async () => {
        atticRoutines = [away()];
        await page.renderApp();
        await openRoutines();
        await until(() => document.querySelector('[data-routine="backup"]') !== null);
        await clickOn(document.querySelector('[data-routine="backup"] [role="switch"]'));
        await until(() => attic.requests('routine.pause').length === 1);
        expect(studio.requests('routine.pause')).toHaveLength(0);

        await clickOn(
            [...document.querySelectorAll<HTMLElement>('[data-routine="backup"] button')].find((entry) => entry.textContent?.includes('Nightly backup')) ?? null
        );
        await until(() => useRoutinesStage.getState().routine?.endpointId === ATTIC);
        await until(() => dialog('Nightly backup')?.textContent?.includes('Runs on') === true);
        expect(dialog('Nightly backup')!.textContent).toContain('Attic');
    });

    test('two machines with the same project and routine each open their own', async () => {
        studioRoutines = [morning()];
        atticRoutines = [routineEntry('morning', 'Morning in the attic')];
        await page.renderApp();
        await openRoutines();
        await until(() => text().includes('Morning in the attic'));
        await act(async () => showRoutine({ endpointId: ATTIC, projectId: ATLAS.projectId, routineId: 'morning' }));
        await until(() => dialog('Runs on')?.querySelector('h2')?.textContent === 'Morning in the attic');
    });

    test('an empty week waits for the machine that may still answer', async () => {
        attic.answer('routine.list', () => new Promise(() => undefined));
        await page.renderApp();
        await until(() => document.querySelector('button[aria-label^="Routines"]') !== null);
        await clickOn(document.querySelector('button[aria-label^="Routines"]'));
        await until(() => dialog('Loading') !== null);

        expect(document.querySelector('[role="grid"]')).toBeNull();
    });

    test('a new routine leaves out a machine that is away, and says where it goes with nothing to choose', async () => {
        await page.renderApp();
        await act(async () => attic.lose());
        await openRoutines();
        await clickOn(buttonWithText('New routine'));
        const form = (): HTMLElement | null => document.querySelector('form[aria-label="New routine"]');
        await until(() => form() !== null);

        expect(choice('Machine')).toBeNull();
        expect(form()!.textContent).toContain('MachineStudio');
        expect(choice('Project')!.textContent).toContain('Atlas');
    });

    test('a new routine does not name the only machine there is', async () => {
        useEndpoints.getState().remove(ATTIC);
        await page.renderApp();
        await openRoutines();
        await clickOn(buttonWithText('New routine'));
        await until(() => document.querySelector('form[aria-label="New routine"]') !== null);

        expect(document.querySelector('form[aria-label="New routine"]')!.textContent).not.toContain('Machine');
    });

    test('a new routine names the machine it goes to beside one of the account that cannot be reached', async () => {
        useEndpoints.getState().remove(ATTIC);
        listUnreachable();
        await page.renderApp();
        await openRoutines();
        await until(() => dialog('Week 43')!.textContent!.includes('Cellar: Not connected'));
        await clickOn(buttonWithText('New routine'));
        await until(() => newForm() !== null);

        expect(choice('Machine')).toBeNull();
        expect(newForm()!.textContent).toContain('MachineStudio');
        expect(newForm()!.textContent).not.toContain('Cellar');
    });

    test('a new routine starts on a machine that is connected, not on one whose link just dropped', async () => {
        await page.renderApp();
        await openRoutines();
        await clickOn(buttonWithText('New routine'));
        await until(() => choice('Machine') !== null);
        const first = choice('Machine')!.textContent!.includes('Attic') ? attic : studio;
        const other = first === attic ? 'Studio' : 'Attic';
        await act(async () => closeRoutineForm());
        await until(() => newForm() === null);
        await act(async () => first.blink());
        await clickOn(buttonWithText('New routine'));
        await until(() => newForm() !== null);
        expect(newForm()!.textContent).toContain(`Machine${other}`);

        await act(async () => closeRoutineForm());
        await until(() => newForm() === null);
        await act(async () => (first === attic ? studio : attic).blink());
        await until(() => buttonWithText('New routine') === null);
    });

    test('a new routine keeps what was filled in while its machine is away, and says why it cannot be saved', async () => {
        await page.renderApp();
        await openRoutines();
        await clickOn(buttonWithText('New routine'));
        await until(() => choice('Machine') !== null);
        const [name, machine] = choice('Machine')!.textContent!.includes('Attic') ? (['Attic', attic] as const) : (['Studio', studio] as const);
        await clickOn(buttonWithText('Command', newForm()!));
        const command = (): HTMLInputElement => newForm()!.querySelector<HTMLInputElement>('input[spellcheck="false"]')!;
        await typeInto(command(), 'make backup');
        const create = (): HTMLButtonElement => buttonWithText('Create routine', newForm()!) as HTMLButtonElement;
        expect(create().disabled).toBe(false);

        await act(async () => machine.lose());
        expect(create().disabled).toBe(true);
        expect(command().value).toBe('make backup');
        expect(newForm()!.textContent).toContain(`${name} is not connected`);

        await act(async () => machine.reopen());
        await until(() => !create().disabled);
        expect(command().value).toBe('make backup');
        expect(newForm()!.textContent).not.toContain('is not connected');
    });

    test('a new routine asks for a machine and a project, and is saved there', async () => {
        await page.renderApp();
        await openRoutines();
        await clickOn(buttonWithText('New routine'));
        await until(() => choice('Machine') !== null && choice('Project') !== null);
        await clickOn(choice('Machine'));
        const option = (label: string): HTMLElement | null =>
            [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((entry) => entry.textContent?.includes(label)) ?? null;
        await until(() => option('Studio') !== null && option('Attic') !== null);
        const other = choice('Machine')!.textContent!.includes('Attic') ? 'Studio' : 'Attic';
        await clickOn(option(other));
        await until(() => choice('Machine')!.textContent!.includes(other));
        const [machine, project, rev] = other === 'Attic' ? ([attic, BOREALIS, 7] as const) : ([studio, ATLAS, 3] as const);
        await until(() => choice('Project')!.textContent!.includes(project.name));

        const form = document.querySelector<HTMLFormElement>('form[aria-label="New routine"]')!;
        await clickOn(buttonWithText('Command', form));
        await typeInto(form.querySelector<HTMLInputElement>('input[spellcheck="false"]')!, 'make backup');
        await clickOn(buttonWithText('Create routine', form));
        await until(() => machine.requests('routine.save').length === 1);

        expect(machine.requests('routine.save')[0]).toMatchObject({ projectId: project.projectId, baseRev: rev });
        await until(() => useRoutinesStage.getState().routine?.endpointId === (other === 'Attic' ? ATTIC : STUDIO));
    });
});

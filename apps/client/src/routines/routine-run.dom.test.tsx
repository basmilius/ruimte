import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import {
    zonedTime,
    type AgentRoutine,
    type ArtifactSummary,
    type ChatItem,
    type EventMap,
    type ModelInfo,
    type ProjectAccounts,
    type RequestMap,
    type RoutineEntry,
    type RoutineRun
} from '@ruimte/contracts';
import { act } from 'react';
import { openRoutineForm } from '@/routines/form-state';
import { showRoutine, useRoutinesStage } from '@/state/routines-stage';
import { TransportError } from '@/transport-api/transport';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, layOutChat, mount, openSubmenu, pressKey, until, type Mounted } from '../../testing/dom';
import { buttonWithText, menuItem, typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';

const AMS = 'Europe/Amsterdam';
const MAIN = emptyCanvas();
const ATLAS = 'project-atlas';

const EFFORT: ModelInfo['options'][number] = {
    id: 'effort',
    label: 'Effort',
    type: 'select',
    defaultChoice: 'medium',
    choices: [
        { id: 'medium', label: 'Medium' },
        { id: 'high', label: 'High' }
    ]
};

function model(slug: string, name: string, isDefault = false): ModelInfo {
    return { slug, name, legacy: false, isDefault, options: [EFFORT] };
}

const CHATS = { chat: true, terminal: true } as never;

const PROVIDERS = [
    fakeProvider('claude', 'Claude Code', { models: [model('opus', 'Opus', true), model('sonnet', 'Sonnet')], defaultModel: 'opus', capabilities: CHATS }),
    fakeProvider('codex', 'Codex', { models: [model('sol', 'Sol', true)], defaultModel: 'sol', capabilities: CHATS })
];

const ACCOUNTS: EventMap['accounts.changed']['accounts'] = {
    claude: { kind: 'claude', label: 'Personal' },
    claude_work: { kind: 'claude', label: 'Work', home: '~/.claude-work' },
    claude_client: { kind: 'claude', label: 'Client', home: '~/.claude-client', enabled: false },
    codex: { kind: 'codex' }
};

const ROUTINE: AgentRoutine = {
    id: 'morning',
    kind: 'agent',
    title: 'Morning summary',
    schedule: { kind: 'weekly', days: [1], time: '09:00' },
    outputKey: 'morning',
    prompt: 'Summarize what changed on main.',
    provider: 'claude',
    selection: { model: 'opus', options: { effort: 'high' } },
    mode: 'supervised',
    perRun: 'continue'
};

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let stored: RoutineEntry;
let rev: number;
let rules: Record<string, ProjectAccounts> | undefined;

function entryOf(patch: Partial<RoutineEntry> = {}): RoutineEntry {
    return {
        routine: ROUTINE,
        projectId: ATLAS,
        projectName: 'Atlas',
        shared: false,
        local: {},
        digest: 'digest-morning',
        approved: true,
        next: null,
        runs: [],
        ...patch
    };
}

function saves(): Array<RequestMap['routine.save']['payload']> {
    return machine.requests('routine.save');
}

/* The pill, by the name of the model it shows. A form lies over the page of its routine, which has a pill too. */
function pill(modelName: string): HTMLButtonElement | null {
    const shown = document.querySelector('form') ?? document;

    return [...shown.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')].find((button) => button.textContent?.includes(modelName)) ?? null;
}

async function openPill(modelName: string): Promise<void> {
    if (document.querySelector('[role="menu"]') === null) {
        await until(() => pill(modelName) !== null);
        await clickOn(pill(modelName));
        await until(() => document.querySelector('[role="menu"]') !== null);
    }
}

async function pick(shown: string, label: string): Promise<void> {
    await openPill(shown);
    await until(() => menuItem(label, 'menuitemradio') !== null);
    await clickOn(menuItem(label, 'menuitemradio'));
}

async function pickIn(shown: string, submenu: string, label: string): Promise<void> {
    await openPill(shown);
    await until(() => menuItem(submenu) !== null);
    await openSubmenu(submenu);
    await clickOn(menuItem(label, 'menuitemradio'));
}

function notice(): string | null {
    return [...document.querySelectorAll('[role="status"]')].map((row) => row.textContent ?? '').find((words) => words.includes('account')) ?? null;
}

async function openDetail(entry: RoutineEntry): Promise<void> {
    stored = entry;
    await page.renderApp();
    await act(async () => showRoutine({ projectId: entry.projectId, routineId: entry.routine.id }));
    await until(() => document.querySelector('section[aria-label="What this routine does"]') !== null);
}

async function openForm(entry: RoutineEntry): Promise<HTMLFormElement> {
    await openDetail(entry);
    await act(async () => openRoutineForm({ projectId: entry.projectId, editing: entry }));
    await until(() => document.querySelector('form') !== null);

    return document.querySelector('form')!;
}

function innermostMenu(): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>('[role="menu"]')].at(-1) ?? null;
}

async function submit(form: HTMLFormElement): Promise<RequestMap['routine.save']['payload']> {
    // The menu stays open for another pick; Escape goes to the innermost one and leaves the form open.
    for (let menu = innermostMenu(); menu !== null; menu = innermostMenu()) {
        const open = menu;
        await pressKey(open, 'Escape');
        await until(() => !open.isConnected);
    }

    await clickOn(buttonWithText('Save', form));
    await until(() => saves().length === 1);

    return saves()[0]!;
}

beforeEach(async () => {
    setSystemTime(zonedTime(2026, 10, 25, 14, 20, AMS));
    localStorage.clear();
    rev = 4;
    rules = undefined;
    stored = entryOf();
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: PROVIDERS }));
    machine.answer('accounts.list', () => ({ accounts: ACCOUNTS, statuses: [] }));
    machine.answer('routine.list', () => ({
        routines: [stored],
        revs: { [stored.projectId]: rev },
        timeZone: AMS,
        ...(rules === undefined ? {} : { accounts: rules })
    }));
    machine.answer('routine.save', ({ routine, shared, account }) => {
        rev += 1;
        stored = { ...stored, routine, shared, local: account ? { account } : {} };

        return { rev, routineId: routine.id };
    });
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
});

afterEach(async () => {
    await act(async () => useRoutinesStage.setState({ open: false, week: 0, filter: 'project', routine: null, runId: null }));
    await page.unmount();
    workspace.close();
    setSystemTime();
});

test('a run of another project than the open one has what its chat saved in its thread', async () => {
    const restoreLayout = layOutChat();
    const chatId = 'chat-vinyl-run';
    const latest: ArtifactSummary['latest'] = {
        versionId: 'digest-v1',
        number: 1,
        createdAt: 5,
        files: [{ name: 'digest.md', mime: 'text/markdown', size: 10, sha256: 'aa' }],
        bytes: 10,
        provenance: { maker: 'agent', machineId: 'mac', chatId },
        copiedTo: []
    };
    const digest: ArtifactSummary = {
        artifactId: 'digest',
        projectId: 'project-vinyl',
        projectName: 'Vinyl',
        title: 'Vinyl digest',
        kind: 'report',
        createdAt: 5,
        latest,
        versionCount: 1,
        totalBytes: 10,
        chatIds: [chatId]
    };
    const said: ChatItem = { id: 'said', kind: 'assistant', createdAt: 1, turnId: null, text: 'Here it is.', streaming: false };
    machine.answer('chat.attach', () => ({ info: chatInfoOf(chatId), items: [said], seq: 1 }));
    machine.answer('artifact.list', ({ projectId }) => ({ artifacts: projectId === digest.projectId ? [digest] : [], elsewhere: [] }));

    try {
        const run: RoutineRun = { runId: 'run-1', routineId: ROUTINE.id, projectId: digest.projectId, kind: 'manual', due: 1, at: 1, state: 'done', chatId };
        await openDetail(entryOf({ projectId: digest.projectId, projectName: 'Vinyl', runs: [run] }));
        await until(() => document.querySelector('button[aria-label^="Vinyl digest, "]') !== null);
    } finally {
        restoreLayout();
    }
});

describe('what the form of a routine saves', () => {
    const VINYL = projectSummary('project-vinyl', 'Vinyl', '/work/vinyl');

    function field(label: string): HTMLButtonElement | null {
        return document.querySelector<HTMLButtonElement>(`form button[aria-label="${label}"]`);
    }

    async function choose(label: string, option: string): Promise<void> {
        await clickOn(field(label));
        const found = (): Element | undefined => [...document.querySelectorAll('[role="option"]')].find((entry) => entry.textContent === option);
        await until(() => found() !== undefined);
        await clickOn(found() ?? null);
        await until(() => field(label)?.textContent?.includes(option) === true);
    }

    test('runs a command in the project folder again once its folder is emptied', async () => {
        const { id, title, schedule, outputKey } = ROUTINE;
        const form = await openForm(entryOf({ routine: { id, title, schedule, outputKey, kind: 'command', command: 'bun test', cwd: 'apps/api' } }));
        await typeInto(form.querySelector<HTMLInputElement>('input[placeholder="."]')!, '');

        expect((await submit(form)).routine).toEqual({ id, title, schedule, outputKey, kind: 'command', command: 'bun test' });
    });

    test('does not overwrite a change made while it was open, and saves what was typed once the person says so', async () => {
        machine.answer('routine.save', ({ baseRev, routine }) => {
            if (baseRev !== rev) {
                throw new TransportError('rev-conflict', 'The routines moved on', { request: 'routine.save' });
            }

            rev += 1;

            return { rev, routineId: routine.id };
        });
        const form = await openForm(entryOf());
        await typeInto(form.querySelector<HTMLInputElement>('input')!, 'Typed here');

        rev = 5;
        stored = entryOf({ routine: { ...ROUTINE, prompt: 'Changed elsewhere.' } });
        const reads = machine.requests('routine.list').length;
        await act(async () => machine.emit('routine.changed', { projectId: ATLAS }));
        await until(() => machine.requests('routine.list').length > reads);

        expect((await submit(form)).baseRev).toBe(4);
        await until(() => form.querySelector('[role="alert"]') !== null);
        expect(form.querySelector('[role="alert"]')!.textContent).toContain('This list changed elsewhere.');

        await clickOn(buttonWithText('Save anyway', form));
        await until(() => document.querySelector('form') === null);
        expect(saves()).toHaveLength(2);
        expect(saves()[1]).toMatchObject({ baseRev: 5, routine: { title: 'Typed here', prompt: ROUTINE.prompt } });
    });

    test('offers the launches of the project it is for, and drops the pick when that changes', async () => {
        const names: Record<string, string> = { [ATLAS]: 'Atlas dev', [VINYL.projectId]: 'Vinyl dev' };
        machine.answer('launches.read', ({ projectId }) => ({
            rev: 1,
            launches: [{ id: 'dev', name: names[projectId]!, kind: 'service' as const, command: 'bun dev', shared: false }],
            approved: []
        }));
        machine.answer('project.list', () => ({ projects: [VINYL] }));
        await page.renderApp();
        await act(async () => machine.emit('project.summary', { summary: VINYL }));
        await act(async () => openRoutineForm({ projectId: ATLAS, pickProject: true }));
        await until(() => field('Project') !== null);

        const form = document.querySelector('form')!;
        await typeInto(form.querySelector<HTMLInputElement>('input')!, 'Start dev');
        await clickOn(buttonWithText('Launch', form));
        await until(() => field('Launch')?.disabled === false);
        await choose('Launch', 'Atlas dev');
        expect(buttonWithText('Create routine', form)!.disabled).toBe(false);

        await choose('Project', 'Vinyl');
        expect(buttonWithText('Create routine', form)!.disabled).toBe(true);
        await until(() => field('Launch')?.disabled === false);
        expect(form.textContent).not.toContain('This project has no launches.');
        await choose('Launch', 'Vinyl dev');
        expect(buttonWithText('Create routine', form)!.disabled).toBe(false);
    });

    test("starts a one-time routine on the machine's own day", async () => {
        // 14:20 on October 25 in Amsterdam is past midnight there.
        machine.answer('routine.list', () => ({ routines: [], revs: {}, timeZone: 'Pacific/Kiritimati' }));
        await page.renderApp();
        await act(async () => openRoutineForm({ projectId: ATLAS }));
        await until(() => document.querySelector('form') !== null);
        await clickOn(buttonWithText('Once', document.querySelector('form')!));

        await until(() => document.querySelector<HTMLInputElement>('form input[type="date"]')?.value === '2026-10-26');
    });
});

describe('the pill in the form of a routine', () => {
    test('sends the account a person picked', async () => {
        const form = await openForm(entryOf());
        await pickIn('Opus', 'Account', 'Work');

        expect(await submit(form)).toMatchObject({ account: 'claude_work', routine: { provider: 'claude', selection: ROUTINE.selection } });
    });

    test('drops the account with a model of another CLI', async () => {
        const form = await openForm(entryOf({ local: { account: 'claude_work' } }));
        await pick('Opus', 'Sol');

        expect(await submit(form)).toMatchObject({ account: null, routine: { provider: 'codex', selection: { model: 'sol', options: {} } } });
    });

    test('goes back to the default account', async () => {
        const form = await openForm(entryOf({ local: { account: 'claude_work' } }));
        await pickIn('Opus', 'Account', 'Default account');

        expect((await submit(form)).account).toBeNull();
    });

    test('says in its place that no agent is installed', async () => {
        machine.answer('provider.list', () => ({ providers: [] }));
        const form = await openForm(entryOf());
        const box = [...form.querySelectorAll('[role="group"]')].find((group) => group.querySelector('.cm-content') !== null);

        await until(() => box?.textContent?.includes('No agent is installed on this machine.') === true);
    });

    test('writes no model for a routine that has none and got none', async () => {
        const { selection: _, ...bare } = ROUTINE;
        const form = await openForm(entryOf({ routine: bare }));
        await until(() => pill('Opus') !== null);

        expect((await submit(form)).routine).not.toHaveProperty('selection');
    });
});

describe('the pill on the page of a routine', () => {
    test('saves a pick at once and keeps every other field', async () => {
        const routine = { ...ROUTINE, fromLater: { kept: true } } as AgentRoutine;
        await openDetail(entryOf({ routine, shared: true, local: { account: 'claude_work' } }));
        await pick('Opus', 'Sonnet');
        await until(() => saves().length === 1);

        expect(saves()[0]).toEqual({
            projectId: ATLAS,
            baseRev: 4,
            routine: { ...routine, selection: { model: 'sonnet', options: {} } },
            shared: true,
            account: 'claude_work'
        });
        await until(() => pill('Sonnet') !== null);
    });

    test('keeps every one of several quick picks, each against the rev the one before it wrote', async () => {
        let finish: (() => void) | null = null;
        machine.answer('routine.save', async ({ routine }) => {
            await new Promise<void>((resolve) => {
                finish = resolve;
            });
            rev += 1;
            stored = { ...stored, routine };

            return { rev, routineId: routine.id };
        });
        await openDetail(entryOf());
        await pick('Opus', 'Sonnet');
        await pick('Sonnet', 'High');
        await pickIn('Sonnet', 'Permission', 'Full access');
        expect(saves()).toHaveLength(1);

        await act(async () => finish!());
        await until(() => saves().length === 2);
        expect(saves()[1]).toMatchObject({
            baseRev: 5,
            routine: { selection: { model: 'sonnet', options: { effort: 'high' } }, mode: 'full-access' }
        });
        await act(async () => finish!());
        await until(() => pill('Sonnet')?.textContent?.includes('High') === true);
        expect(saves()).toHaveLength(2);
    });

    test('says that the routine changed meanwhile and shows the stored model again', async () => {
        machine.answer('routine.save', () => {
            throw new TransportError('rev-conflict', 'The project moved on', { request: 'routine.save' });
        });
        await openDetail(entryOf());
        await pick('Opus', 'Sonnet');
        await until(() => document.querySelector('[role="alert"]') !== null);

        expect(document.querySelector('[role="alert"]')?.textContent).toBe('The routines changed in the meantime. Try again.');
        expect(pill('Opus')).not.toBeNull();
        expect(pill('Sonnet')).toBeNull();
    });

    test('cannot be used while the routine waits for approval, since a save would approve it', async () => {
        await openDetail(entryOf({ approved: false, held: 'outside' }));
        await until(() => pill('Opus') !== null);

        expect(pill('Opus')!.disabled).toBe(true);
    });

    test('says when its account left the machine or was turned off', async () => {
        await openDetail(entryOf({ local: { account: 'claude_old' } }));
        await until(() => notice() !== null);
        expect(notice()).toBe('This account is no longer on this machine. Pick another one.');

        stored = entryOf({ local: { account: 'claude_client' } });
        await act(async () => machine.emit('routine.changed', { projectId: ATLAS }));
        await until(() => notice() === 'This account is turned off. Turn it on or pick another one.');
    });

    test('follows the accounts of the project the routine is in, also when another one is open', async () => {
        rules = { 'project-borealis': { claude: { off: ['claude_work'] } } };
        await openDetail(entryOf({ projectId: 'project-borealis', projectName: 'Borealis', local: { account: 'claude_work' } }));

        await until(() => notice() !== null);
        expect(notice()).toBe('This project does not use this account. Pick another one.');
    });
});

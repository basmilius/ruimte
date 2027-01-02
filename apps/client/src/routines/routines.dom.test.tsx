import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import { formatClock, formatDateTime } from '@adecore/ui/format';
import { EditorView } from '@codemirror/view';
import { REQUEST_SCHEMAS, zonedTime, type RequestType, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import { act } from 'react';
import { liveCanvas } from '@/state/canvas';
import { showRoutine, showRoutineRun, useRoutinesPanel } from '@/state/routines-panel';
import { useUi } from '@/state/ui';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, layOutChat, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { button, buttonWithText, everything, menuLabels, typeInto } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { claudeProvider } from '../../testing/fake-provider';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';
import { AMS, NOW, routineEntry, routineRun } from '../../testing/routine-fixtures';
import {
    openRoutineRow,
    openRoutines,
    routineCard,
    routineRow,
    routinesButton,
    routinesPanel,
    routinesViewButton,
    rowsUnder
} from '../../testing/routines-panel';

const MAIN = emptyCanvas();
const ATLAS = 'project-atlas';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let routines: RoutineEntry[];

const MORNING = routineEntry('morning', 'Morning summary', {
    runs: [
        routineRun('fri', 23, { state: 'skipped', skipped: 'overlap' }),
        routineRun('thu', 22, { state: 'done', waited: true }),
        routineRun('wed', 21, { state: 'done', kind: 'caught-up', at: zonedTime(2026, 10, 21, 9, 41, AMS) }),
        routineRun('tue', 20, { state: 'limit' }),
        routineRun('mon', 19, { state: 'done' })
    ]
});

const HELD: RoutineEntry = {
    ...routineEntry('changelog', 'Weekly changelog draft', { approved: false, held: 'outside', shared: true, next: null }),
    routine: {
        ...MORNING.routine,
        id: 'changelog',
        title: 'Weekly changelog draft',
        outputKey: 'changelog',
        schedule: { kind: 'weekly', days: [5], time: '16:00' }
    }
};

const CLAUDE = claudeProvider({ chat: true, terminal: true, hooks: true, diffs: 'before-after', slashCommands: true });

function promptEditor(form: ParentNode): EditorView {
    return EditorView.findFromDOM(form.querySelector<HTMLElement>('.cm-content')!)!;
}

async function typePrompt(form: ParentNode, words: string): Promise<void> {
    await act(async () => {
        const view = promptEditor(form);
        view.dispatch(view.state.replaceSelection(words), { userEvent: 'input.type' });
    });
}

/* The machine has these routines from now on, and the panel has read them. */
async function listNow(...entries: RoutineEntry[]): Promise<void> {
    routines = entries;
    await act(async () => machine.emit('routine.changed', { projectId: ATLAS }));
    await until(() => entries.every(({ routine }) => routineRow(routine.title) !== null));
}

async function openNewForm(): Promise<HTMLElement> {
    await openRoutines();
    await clickOn(button('New routine', routinesPanel()!));
    await until(() => routineCard('New routine')?.querySelector('form') != null);

    return routineCard('New routine')!.querySelector('form')!;
}

async function rightClick(element: Element): Promise<void> {
    await act(async () => {
        element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 2 }));
    });
    await until(() => menuLabels().length > 0);
}

beforeEach(async () => {
    setSystemTime(NOW);
    localStorage.clear();
    routines = [MORNING];
    machine = new FakeMachine();
    machine.answer('provider.list', () => ({ providers: [CLAUDE] }));
    machine.answer('routine.list', () => ({ routines, revs: { [ATLAS]: 4 }, timeZone: AMS }));
    machine.answer('routine.runs', () => ({ runs: [] }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    setSystemTime();
});

describe('the Routines panel', () => {
    test('opens from the clock and from its key, and closes the same way', async () => {
        await openRoutines();
        expect(machine.requests('routine.watch')).toHaveLength(1);
        expect(rowsUnder('Tomorrow')).toHaveLength(1);
        await clickOn(routinesButton());
        await until(() => routinesPanel() === null);

        const pressShortcut = (): Promise<void> => pressKey(document.body, 's', { altKey: true, metaKey: isApplePlatform(), ctrlKey: !isApplePlatform() });
        await pressShortcut();
        await until(() => routinesPanel() !== null);
        await pressShortcut();
        await until(() => routinesPanel() === null);
    });

    test('takes the place of another panel', async () => {
        await act(async () => useUi.getState().setPanel({ open: true, kind: 'output' }));
        await openRoutines();
        expect(useUi.getState().panel).toMatchObject({ open: true, kind: 'routines' });
    });

    test('a row opens its card, the same row closes it and another one switches it', async () => {
        await openRoutines();
        await listNow(MORNING, routineEntry('evening', 'Evening check', { next: zonedTime(2026, 10, 25, 18, 0, AMS) }));
        await openRoutineRow('Morning summary');
        await openRoutineRow('Evening check');
        expect(routineCard('Morning summary')).toBeNull();

        await clickOn(routineRow('Evening check'));
        await until(() => routineCard('Evening check') === null);
    });

    test('the arrow keys go from row to row and take the open card along', async () => {
        await openRoutines();
        await listNow(MORNING, routineEntry('evening', 'Evening check', { next: zonedTime(2026, 10, 25, 18, 0, AMS) }));
        await openRoutineRow('Evening check');
        await act(async () => routineRow('Evening check')!.focus());
        await pressKey(routineRow('Evening check')!, 'ArrowDown');
        await until(() => routineCard('Morning summary') !== null);
        expect(document.activeElement).toBe(routineRow('Morning summary'));
    });

    test('Escape closes the card and leaves the panel', async () => {
        await openRoutines();
        const card = await openRoutineRow('Morning summary');
        await pressKey(card, 'Escape');
        await until(() => routineCard('Morning summary') === null);
        expect(routinesPanel()).not.toBeNull();
    });

    test('closing the panel closes the card with it', async () => {
        await openRoutines();
        await openRoutineRow('Morning summary');
        await clickOn(routinesButton());
        await until(() => routineCard('Morning summary') === null);
        await openRoutines();
        expect(routineCard('Morning summary')).toBeNull();
    });

    test('a right click on a row offers what the routine can be asked, with Remove last', async () => {
        await openRoutines();
        await until(() => routineRow('Morning summary') !== null);
        await rightClick(routineRow('Morning summary')!);
        expect(menuLabels()).toEqual(['Run now', 'Edit', 'Pause', 'Show on canvas', 'Remove']);

        await clickOn(document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')[2] ?? null);
        await until(() => machine.requests('routine.pause').length === 1);
        expect(machine.requests('routine.pause')[0]).toEqual({ projectId: ATLAS, routineId: 'morning' });
    });

    test('a paused routine stands under Off, and Resume picks it up again', async () => {
        await openRoutines();
        await listNow(MORNING, routineEntry('bundle', 'Bundle size report', { local: { pausedAt: zonedTime(2026, 10, 13, 10, 0, AMS) }, next: null }));
        expect(rowsUnder('Off')).toEqual(['Bundle size reportPaused']);
        await rightClick(routineRow('Bundle size report')!);
        await clickOn([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Resume') ?? null);
        await until(() => machine.requests('routine.resume').length === 1);
        expect(machine.requests('routine.resume')[0]).toEqual({ projectId: ATLAS, routineId: 'bundle' });
    });

    test('has what waits in another project too, so the dot on the clock is never unexplained', async () => {
        await openRoutines();
        const elsewhere = { projectId: 'project-other', projectName: 'Other' };
        routines = [MORNING, { ...HELD, ...elsewhere }, routineEntry('quiet', 'Quiet check', elsewhere)];
        await act(async () => machine.emit('routine.changed', { projectId: 'project-other' }));
        await until(() => rowsUnder('Needs you').length === 1);
        expect(rowsUnder('Needs you')[0]).toContain('Weekly changelog draft');
        expect(routinesButton()?.getAttribute('aria-label')).toBe('Routines, 1 needs you');
        expect(routineRow('Quiet check')).toBeNull();
    });

    test('a machine without routines shows no clock', async () => {
        await act(async () => machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => !type.startsWith('routine.'))));
        await until(() => document.body.querySelector('nav[aria-label="Tools"] button[aria-label="Search"]') !== null);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(routinesButton()).toBeNull();
    });
});

describe('the week', () => {
    async function openDay(day: string): Promise<void> {
        await until(() => document.querySelector(`[data-day="${day}"]`) !== null);
        await clickOn(document.querySelector(`[data-day="${day}"]`));
        await until(() => document.querySelector(`[data-day="${day}"]`)?.getAttribute('aria-checked') === 'true');
    }

    test('folds the runs of a routine through the day, and opens the one that failed', async () => {
        const hour = (value: number): number => zonedTime(2026, 10, 23, value, 0, AMS);
        const runs = [12, 11, 10, 9].map((value) => ({
            ...routineRun(`h${value}`, 23, { state: value === 10 ? 'failed' : 'done', ...(value === 10 ? { error: 'The registry did not answer' } : {}) }),
            routineId: 'hourly',
            due: hour(value),
            at: hour(value)
        }));
        const hourly = routineEntry('hourly', 'Build check', { runs });
        await openRoutines();
        await listNow({
            ...hourly,
            routine: { ...hourly.routine, schedule: { kind: 'interval', days: [1, 2, 3, 4, 5, 6, 7], every: 60, from: '09:00', to: '17:00' } }
        });
        await clickOn(routinesViewButton('Week'));
        await until(
            () => routineRow('Build check')?.textContent?.includes(`Every hour until ${formatClock(zonedTime(2026, 10, 25, 17, 0, AMS), AMS)}`) === true
        );

        await openDay('2026-10-23');
        await until(() => routineRow('4 runs, 1 failed') !== null);
        const card = await openRoutineRow('4 runs, 1 failed', 'Build check');
        expect(card.textContent).toContain('The registry did not answer');
    });

    test('a run the machine made up for after midnight is told by the day it ran', async () => {
        const due = zonedTime(2026, 10, 21, 23, 0, AMS);
        const late = routineRun('late-run', 21, { state: 'done', kind: 'caught-up', due, at: zonedTime(2026, 10, 22, 8, 12, AMS) });
        await openRoutines();
        await listNow(routineEntry('late', 'Late check', { runs: [late] }));
        await clickOn(routinesViewButton('Week'));
        await openDay('2026-10-21');
        const card = await openRoutineRow('Late check');
        expect(card.querySelector('header')?.textContent).toContain(
            formatDateTime(late.at, { weekday: 'short', day: 'numeric', month: 'short', timeZone: AMS })
        );
        expect(card.textContent).toContain('ran when the machine woke');
    });

    test('asks the machine for the runs of a week its list does not reach', async () => {
        const old = routineRun('old', 5, { state: 'done', routineId: 'morning' });
        machine.answer('routine.runs', () => ({ runs: [old] }));
        await openRoutines();
        await until(() => routineRow('Morning summary') !== null);
        await clickOn(routinesViewButton('Week'));
        await openDay('2026-10-05');
        await until(() => routineRow('Morning summary') !== null);
        expect(machine.requests('routine.runs')).toContainEqual({ from: zonedTime(2026, 10, 5, 0, 0, AMS), to: zonedTime(2026, 10, 12, 0, 0, AMS) });
    });

    test('says that a machine from before older runs could be asked for has to be updated', async () => {
        await act(async () => machine.answersOnly((Object.keys(REQUEST_SCHEMAS) as RequestType[]).filter((type) => type !== 'routine.runs')));
        await openRoutines();
        await until(() => routineRow('Morning summary') !== null);
        await clickOn(routinesViewButton('Week'));
        await openDay('2026-10-05');
        await until(() => routinesPanel()?.textContent?.includes('to see older runs.') === true);
        expect(machine.requests('routine.runs')).toEqual([]);
    });
});

describe('the card of a routine', () => {
    test('Run now shows the run it started, and Stop ends it', async () => {
        machine.answer('routine.runNow', () => {
            routines = [
                { ...MORNING, runs: [routineRun('now', 25, { state: 'running', kind: 'manual', at: NOW, due: NOW, endedAt: undefined }), ...MORNING.runs] }
            ];

            return { outcome: 'started' as const, runId: 'now' };
        });
        await openRoutines();
        const card = await openRoutineRow('Morning summary');
        await clickOn(button('Run now', card));
        await until(() => machine.requests('routine.runNow').length === 1);
        expect(machine.requests('routine.runNow')[0]).toEqual({ projectId: ATLAS, routineId: 'morning' });

        await act(async () => machine.emit('routine.changed', { projectId: ATLAS }));
        await until(() => button('Stop', routineCard('Morning summary')!) !== null);
        expect(rowsUnder('Today')[0]).toContain('Running since');
        await clickOn(button('Stop', routineCard('Morning summary')!));
        await until(() => machine.requests('routine.stop').length === 1);
        expect(machine.requests('routine.stop')[0]).toEqual({ projectId: ATLAS, routineId: 'morning', runId: 'now' });
    });

    test('a run that asks something can be stopped, and answered while its changed routine waits for approval', async () => {
        const asking = routineRun('sun', 25, { state: 'needs-you', endedAt: undefined, chatId: 'routine-chat-sun' });
        await openRoutines();
        await listNow({ ...MORNING, approved: false, held: 'outside', runs: [asking, ...MORNING.runs] });
        const card = await openRoutineRow('Morning summary');
        expect(card.textContent).not.toContain('May this routine run?');
        await clickOn(buttonWithText('Settings', card));
        await until(() => card.textContent!.includes('May this routine run?'));

        await clickOn(button('Stop', card));
        await until(() => machine.requests('routine.stop').length === 1);
        expect(machine.requests('routine.stop')[0]).toMatchObject({ runId: 'sun' });
    });

    test('the run a machine started late leaves the card of another routine alone', async () => {
        const started = Promise.withResolvers<{ outcome: 'started'; runId: string }>();
        machine.answer('routine.runNow', () => started.promise);
        await openRoutines();
        await listNow(MORNING, routineEntry('evening', 'Evening check', { runs: [routineRun('eve', 24, { state: 'done', routineId: 'evening' })] }));
        await clickOn(button('Run now', await openRoutineRow('Morning summary')));
        await openRoutineRow('Evening check');
        const before = useRoutinesPanel.getState().card;

        await act(async () => started.resolve({ outcome: 'started', runId: 'now' }));
        expect(useRoutinesPanel.getState().card).toBe(before);
    });

    test('Run now of a launch that did not start says what holds it', async () => {
        await openRoutines();
        await listNow({
            ...MORNING,
            routine: { id: 'morning', kind: 'launch', title: 'Dev', launchId: 'dev', schedule: MORNING.routine.schedule, outputKey: 'dev' }
        });
        const card = await openRoutineRow('Dev');
        const runNow = async (outcome: 'held' | 'busy'): Promise<void> => {
            machine.answer('routine.runNow', () => ({ outcome }));
            await clickOn(button('Run now', card));
        };

        await runNow('held');
        await until(() => everything().includes('Approve the launch of this routine first.'));
        await runNow('busy');
        await until(() => everything().includes('The previous run is still going, or another launch uses its port.'));
    });

    test('approving a routine from git sends the digest that was shown, and the card stays', async () => {
        await openRoutines();
        await listNow(MORNING, HELD);
        const card = await openRoutineRow('Weekly changelog draft');
        expect(card.textContent).toContain('May this routine run?');
        expect(card.textContent).toContain('Every Friday at');
        expect(card.textContent).toContain('Added through the project file');
        await clickOn(buttonWithText('Approve', card));
        await until(() => machine.requests('routine.approve').length === 1);
        expect(machine.requests('routine.approve')[0]).toEqual({ projectId: ATLAS, routineId: 'changelog', digest: 'digest-changelog' });

        await listNow(MORNING, { ...HELD, approved: true, held: undefined, next: zonedTime(2026, 10, 30, 16, 0, AMS) });
        await until(() => rowsUnder('Later').some((row) => row.includes('Weekly changelog draft')));
        expect(routineCard('Weekly changelog draft')?.textContent).not.toContain('May this routine run?');
    });

    test('a one-time routine whose time has passed says so where it is approved', async () => {
        await openRoutines();
        await listNow({ ...HELD, routine: { ...HELD.routine, schedule: { kind: 'once', date: '2026-10-24', time: '09:00' } } });
        const card = await openRoutineRow('Weekly changelog draft');
        expect(card.textContent).toContain('Approve it, then use Run now');
    });

    test('a run that waits says what its chat asks, once the machine said so', async () => {
        const waiting = routineRun('sun', 25, { state: 'needs-you', chatId: 'routine-chat-sun', at: zonedTime(2026, 10, 25, 9, 0, AMS) });
        await openRoutines();
        await listNow({ ...MORNING, runs: [waiting, ...MORNING.runs] });
        await until(() => rowsUnder('Needs you')[0]?.includes('Since') === true);
        const question = { id: 'q1', header: 'Branch', question: 'Which branch should the summary cover?', choices: [], multiSelect: false };
        const info = chatInfoOf('routine-chat-sun', {
            status: 'needs-you',
            requests: [{ requestId: 'r1', itemId: 'i1', kind: 'question', createdAt: waiting.at, question: { questions: [question] } }]
        });
        await act(async () => machine.emit('chat.status', { chatId: 'routine-chat-sun', info }));
        await until(() => rowsUnder('Needs you')[0]?.includes('Which branch should the summary cover?') === true);
    });

    test('opens as a window with every run, and a pick shows that one', async () => {
        await openRoutines();
        const card = await openRoutineRow('Morning summary');
        expect(card.querySelector('header')?.textContent).toContain('Thu');
        await clickOn(button('Open in a window', card));
        const runs = (): HTMLButtonElement[] => [
            ...(routineCard('Morning summary')?.querySelectorAll<HTMLButtonElement>('nav[aria-label="Runs"] button') ?? [])
        ];
        await until(() => runs().length > 0);
        expect(runs()).toHaveLength(5);
        expect(runs()[1]!.getAttribute('aria-current')).toBe('true');
        await clickOn(runs()[3]!);
        await until(() => runs()[3]!.getAttribute('aria-current') === 'true');
        expect(routineCard('Morning summary')!.textContent).toContain('Usage limit');

        // Friday's run never started, and the window says why.
        await clickOn(runs()[0]!);
        await until(() => routineCard('Morning summary')!.textContent!.includes('Skipped, the previous run had not finished'));
    });

    test('the keys of the canvas under it do nothing while it is a window', async () => {
        await openRoutines();
        const card = await openRoutineRow('Morning summary');
        await clickOn(button('Open in a window', card));
        await until(() => card.contains(document.activeElement));
        await pressKey(document.activeElement as HTMLElement, 'n', { altKey: true });
        expect(Object.keys(liveCanvas('main')?.nodes ?? {})).toEqual([]);

        await clickOn(button('Close', card));
        await until(() => routineCard('Morning summary') === null);
        await pressKey(document.body, 'n', { altKey: true });
        await until(() => Object.values(liveCanvas('main')?.nodes ?? {}).some((node) => node.kind === 'note'));
    });

    test('a result opens as a window at once', async () => {
        await openRoutines();
        await listNow({ ...MORNING, runs: [routineRun('sat', 24, { state: 'failed', error: 'No network' }), ...MORNING.runs] });
        await clickOn(routinesViewButton('Results'));
        await until(() => rowsUnder('Yesterday').length === 1);
        const card = await openRoutineRow('No network', 'Morning summary');
        expect(card.querySelector('nav[aria-label="Runs"]')).not.toBeNull();
    });

    test("a run's chat shows its thread", async () => {
        const thread = [
            { id: 'u1', kind: 'user', turnId: 'turn-1', createdAt: 0, text: 'Summarize what changed on main.' },
            { id: 'a1', kind: 'assistant', turnId: 'turn-1', createdAt: 1, text: 'Three commits on main, all checks green.', streaming: false }
        ];
        const restoreLayout = layOutChat();
        try {
            machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: thread, seq: thread.length }) as never);
            await openRoutines();
            await listNow(withChat('chat-thu'));
            await act(async () => showRoutineRun({ projectId: ATLAS, routineId: 'morning', runId: 'thu' }));
            await until(() => routineCard('Morning summary')?.textContent?.includes('Three commits on main, all checks green.') === true);
            expect(routineCard('Morning summary')!.textContent).toContain('Summarize what changed on main.');
            expect(machine.requests('chat.attach').map((request) => request.chatId)).toEqual(['chat-thu']);
        } finally {
            restoreLayout();
        }
    });

    test('a person answers a run there', async () => {
        machine.answer('chat.attach', ({ chatId }) => ({ info: chatInfoOf(chatId), items: [], seq: 0 }));
        machine.answer('chat.send', () => ({ queued: false, turnId: 'turn-1' }));
        await openRoutines();
        await listNow(withChat('chat-answered'));
        await act(async () => showRoutineRun({ projectId: ATLAS, routineId: 'morning', runId: 'thu' }));
        const column = (): Element | null => routineCard('Morning summary')?.querySelector('.chat-column') ?? null;
        await until(() => column()?.querySelector('.cm-content') != null);

        await typePrompt(column()!, 'Leave the merges out');
        await pressKey(promptEditor(column()!).contentDOM, 'Enter');
        await until(() => machine.requests('chat.send').length === 1);

        expect(machine.requests('chat.send')[0]).toMatchObject({ chatId: 'chat-answered', text: 'Leave the merges out' });
        expect(promptEditor(column()!).state.doc.toString()).toBe('');
        expect(routineCard('Morning summary')).not.toBeNull();
    });
});

function withChat(chatId: string): RoutineEntry {
    return { ...MORNING, runs: MORNING.runs.map((run): RoutineRun => (run.runId === 'thu' ? { ...run, chatId } : run)) };
}

describe('the form of a routine', () => {
    test('stays over a press on the work, which closes a card', async () => {
        const pressWork = async (): Promise<void> => {
            const work = document.querySelector('.ade-workspace-sheet')!;
            await act(async () => {
                work.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse' }));
                work.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
            });
            await clickOn(work);
        };
        await openNewForm();
        await pressWork();
        expect(routineCard('New routine')).not.toBeNull();

        await clickOn(buttonWithText('Cancel', routineCard('New routine')!));
        await until(() => routineCard('New routine') === null);
        await openRoutineRow('Morning summary');
        await pressWork();
        await until(() => routineCard('Morning summary') === null);
    });

    test('keeps what a person typed when they press a row or ask for another one', async () => {
        const form = await openNewForm();
        await typeInto(form.querySelector<HTMLInputElement>('input')!, 'Release notes');
        await clickOn(routineRow('Morning summary'));
        await clickOn(button('New routine', routinesPanel()!));

        expect(routineCard('Morning summary')).toBeNull();
        expect(routineCard('New routine')!.querySelector<HTMLInputElement>('input')!.value).toBe('Release notes');
    });

    test('an edit given up has the card back, and a save shows the routine under what comes next', async () => {
        machine.answer('routine.save', ({ routine }) => {
            routines = [{ ...MORNING, routine }];

            return { rev: 5, routineId: routine.id };
        });
        await openRoutines();
        await clickOn(routinesViewButton('Week'));
        await act(async () => showRoutine({ projectId: ATLAS, routineId: 'morning' }));
        await until(() => routineCard('Morning summary') !== null);
        const edit = async (): Promise<HTMLElement> => {
            await clickOn(button('More', routineCard('Morning summary')!));
            await until(() => menuLabels().includes('Edit'));
            await clickOn([...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === 'Edit') ?? null);
            await until(() => routineCard('Edit routine') !== null);

            return routineCard('Edit routine')!;
        };

        await pressKey(await edit(), 'Escape');
        await until(() => routineCard('Morning summary') !== null);

        const form = await edit();
        await typeInto(form.querySelector<HTMLInputElement>('input')!, 'Morning report');
        await clickOn(buttonWithText('Save', form));
        await act(async () => machine.emit('routine.changed', { projectId: ATLAS }));
        await until(() => routineCard('Morning report') !== null);
        expect(routinesViewButton('Next')?.getAttribute('aria-checked')).toBe('true');
    });

    test('a cron routine waits for an expression it reads, shows its next times and sends it', async () => {
        const form = await openNewForm();
        await typePrompt(form, 'Check the build.');
        await clickOn(buttonWithText('Cron', form));
        await until(() => [...form.querySelectorAll('label')].some((label) => label.textContent === 'Cron expression'));
        const label = [...form.querySelectorAll('label')].find((candidate) => candidate.textContent === 'Cron expression')!;
        const field = document.getElementById(label.htmlFor) as HTMLInputElement;
        const create = buttonWithText('Create routine', form) as HTMLButtonElement;

        await typeInto(field, '*/5 * * * *');
        expect(form.querySelector('[role="alert"]')?.textContent).toStartWith('Keep at least 15 minutes between runs.');
        expect(create.disabled).toBe(true);
        await typeInto(field, '0 25 * * *');
        expect(form.querySelector('[role="alert"]')?.textContent).toBe('The hour (0-23) field does not take "25".');

        await typeInto(field, ' 30 8  * * 1-5');
        expect(form.querySelector('[role="alert"]')).toBeNull();
        const shown = (day: number): string =>
            formatDateTime(zonedTime(2026, 10, day, 8, 30, AMS), {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                timeZone: AMS
            });
        expect(form.querySelector('[data-cron-next]')?.textContent).toBe(`Next: ${[26, 27, 28].map(shown).join(', ')}`);
        expect(create.disabled).toBe(false);
        await clickOn(create);
        await until(() => machine.requests('routine.save').length === 1);
        expect(machine.requests('routine.save')[0]!.routine.schedule).toEqual({ kind: 'cron', expression: '30 8 * * 1-5' });
    });

    test("a $ in the prompt offers the agent's skills in this project, and the pick goes with the routine", async () => {
        machine.answer('routine.skills', () => ({
            skills: [
                { name: 'html-report', description: 'Writes a report as a page.', source: 'user' as const },
                { name: 'release-notes', description: 'Drafts release notes.', source: 'project' as const }
            ]
        }));
        const form = await openNewForm();
        await until(() => machine.requests('routine.skills').length > 0);
        expect(machine.requests('routine.skills')[0]).toEqual({ projectId: ATLAS, provider: 'claude' });

        await typePrompt(form, 'Summarize the week with $ht');
        const option = (name: string): Element | undefined => [...form.querySelectorAll('[role="option"]')].find((row) => row.textContent?.includes(name));
        await until(() => option('$html-report') !== undefined);
        expect(option('$release-notes')).toBeUndefined();
        // Picked with the keyboard: happy-dom builds an event's path after the pick took the row away, which reads as a press outside the card.
        await pressKey(promptEditor(form).contentDOM, 'Enter');
        expect(promptEditor(form).state.doc.toString()).toBe('Summarize the week with $html-report ');
        expect(form.querySelector('[role="option"]')).toBeNull();

        await clickOn(buttonWithText('Create routine', form));
        await until(() => machine.requests('routine.save').length === 1);
        expect(machine.requests('routine.save')[0]!.routine).toMatchObject({
            kind: 'agent',
            prompt: 'Summarize the week with $html-report',
            picked: { skills: ['html-report'] }
        });
    });

    test('a routine through the day sends its days, its step and its first and last time', async () => {
        const form = await openNewForm();
        await typePrompt(form, 'Check the build.');
        await clickOn(buttonWithText('Through the day', form));
        await until(() => form.querySelector('[aria-label="How often"]') !== null);
        await clickOn(buttonWithText('Sat', form));
        await clickOn(form.querySelector('[aria-label="How often"]'));
        await until(() => document.querySelector('[role="option"]') !== null);
        await clickOn([...document.querySelectorAll('[role="option"]')].find((option) => option.textContent === 'every 30 minutes') ?? null);
        await typeInto(form.querySelector<HTMLInputElement>('input[aria-label="First time"]')!, '08:00');
        await typeInto(form.querySelector<HTMLInputElement>('input[aria-label="Last time"]')!, '18:00');
        await clickOn(buttonWithText('Create routine', form));
        await until(() => machine.requests('routine.save').length === 1);
        expect(machine.requests('routine.save')[0]!.routine.schedule).toEqual({
            kind: 'interval',
            days: [1, 2, 3, 4, 5, 6],
            every: 30,
            from: '08:00',
            to: '18:00'
        });
    });
});

import { afterEach, beforeEach, expect, jest, spyOn, test } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { AgentRequest, AgentStatus, ChatRequestSummary, PushAttentionEntry } from '@ruimte/contracts';
import * as actionPort from '@/action-port/perform';
import { isUnseen, startAttentionWatch, useAttention } from '@/state/attention';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { watchPushAttention } from '@/state/push-attention';
import { useSessions } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import { useSnoozes } from '@/state/snooze';
import { useUi } from '@/state/ui';
import type { Transport } from '@/transport-api/transport';
import { chatInfoOf } from '../../testing/chat-info';
import { recordPlayed, soundsSettled } from '../../testing/sounds';
import { notifyFromExtension, notifyRequested, startAgentNotifications } from './notifications';
import { setSoundPorts } from './sounds';

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

/*
 * A window without focus whose notifications land in `shown`, and the body of each one closed in `closed`;
 * the returned function puts the globals back.
 */
function fakeNotifications(shown: { title: string; options: NotificationOptions }[], closed: (string | undefined)[] = []): () => void {
    const originals = new Map(['window', 'document', 'Notification'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    class FakeNotification {
        static permission = 'granted';
        onclick: (() => void) | null = null;
        private readonly body: string | undefined;
        constructor(title: string, options: NotificationOptions) {
            this.body = options.body;
            shown.push({ title, options });
        }
        close(): void {
            closed.push(this.body);
        }
    }
    Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: { Notification: FakeNotification, focus() {}, addEventListener() {}, removeEventListener() {} }
    });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { hasFocus: () => false } });
    Object.defineProperty(globalThis, 'Notification', { configurable: true, value: FakeNotification });
    return () => {
        for (const [key, descriptor] of originals) {
            if (descriptor) {
                Object.defineProperty(globalThis, key, descriptor);
            } else {
                Reflect.deleteProperty(globalThis, key);
            }
        }
    };
}

function loadBuildTerminal(): void {
    useDocument
        .getState()
        .load(
            { version: 3, rev: 1, name: 'Project', color: '#000', views: [{ kind: 'terminal', id: 'agent', name: 'Build', node: { provider: 'codex' } }] },
            null
        );
}

function setStatus(key: string, status: AgentStatus): void {
    useSessions.getState().setAgent(key, { kind: 'codex', status, live: true, agentSessionId: 'cli', transcriptPath: null, updatedAt: 1 });
}

/* 12:30, inside the hours `quietAtNoon` sets, which are read on this computer's clock. */
const DURING_QUIET_HOURS = new Date(2026, 10, 4, 12, 30).getTime();

/* Quiet hours from 12:00 to 13:00 on every day; the returned function puts the person's own back. */
function quietAtNoon(): () => void {
    const { quietHoursOn, quietHoursDays, quietHoursStart, quietHoursEnd } = useSettings.getState();
    useSettings.setState({ quietHoursOn: true, quietHoursDays: [1, 2, 3, 4, 5, 6, 7], quietHoursStart: '12:00', quietHoursEnd: '13:00' });

    return () => useSettings.setState({ quietHoursOn, quietHoursDays, quietHoursStart, quietHoursEnd });
}

test('completed turns only leave an unread mark; needs-you and requested alerts notify', async () => {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const restore = fakeNotifications(shown);
    const endpointId = currentEndpointId();
    const key = endpointKey(endpointId, 'agent');
    let stopAttention = () => {};
    let stopNotifications = () => {};
    try {
        loadBuildTerminal();
        stopAttention = startAttentionWatch();
        stopNotifications = startAgentNotifications();
        setStatus(key, 'running');
        setStatus(key, 'idle');
        expect(shown).toEqual([]);
        expect(useAttention.getState().unseen[key]).toBeDefined();
        setStatus(key, 'running');
        setStatus(key, 'needs-you');
        setStatus(key, 'needs-you');
        expect(shown).toEqual([]);
        jest.advanceTimersByTime(1_000);
        await soundsSettled();
        expect(shown).toHaveLength(1);
        notifyRequested(endpointId, { projectId: 'project', viewId: 'agent', nodeId: 'agent', title: 'Build', body: 'The build is ready.' });
        await soundsSettled();
        expect(shown).toHaveLength(2);
        expect(shown[1]).toMatchObject({ title: 'Build', options: { body: 'The build is ready.', silent: true } });
    } finally {
        stopNotifications();
        stopAttention();
        useSessions.getState().forget(key);
        useAttention.getState().setUnseen(new Set());
        useDocument.getState().load(null, null);
        restore();
    }
});

test('a machine that keeps finished turns decides the marks, whichever project is open and whoever reads them', async () => {
    const restore = fakeNotifications([]);
    const originalFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
    Object.defineProperty(globalThis, 'requestAnimationFrame', { configurable: true, value: () => 0 });
    const endpointId = currentEndpointId();
    const key = endpointKey(endpointId, 'agent');
    const unseen = (): boolean => isUnseen(useAttention.getState().unseen, endpointId, 'agent');
    let receive = (_entry: PushAttentionEntry): void => undefined;
    const transport = {
        status: 'open',
        on: (_event: string, listener: typeof receive) => {
            receive = listener;
            return () => undefined;
        },
        subscribeStatus: () => () => undefined,
        request: async () => ({ entries: [], marksFrom: 0, turns: true })
    } as unknown as Transport;
    const stopPush = watchPushAttention(endpointId, transport);
    let stopAttention = () => {};

    try {
        await soundsSettled();
        loadBuildTerminal();
        stopAttention = startAttentionWatch();
        setStatus(key, 'running');
        setStatus(key, 'idle');
        expect(unseen()).toBe(false);
        receive({ nodeId: 'agent', issuedAt: 100, readThrough: 0 });
        expect(unseen()).toBe(true);

        useSessions.getState().clear(endpointId);
        useDocument.getState().load({ version: 3, rev: 1, name: 'Other', color: '#000', views: [] }, null);
        setStatus(key, 'idle');
        expect(unseen()).toBe(true);

        // Read on a phone.
        receive({ nodeId: 'agent', issuedAt: 100, readThrough: 100 });
        expect(unseen()).toBe(false);
    } finally {
        stopAttention();
        stopPush();
        useSessions.getState().forget(key);
        useAttention.getState().setUnseen(new Set());
        useDocument.getState().load(null, null);
        restore();

        if (originalFrame) {
            Object.defineProperty(globalThis, 'requestAnimationFrame', originalFrame);
        } else {
            Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
        }
    }
});

test.each(['chat', 'terminal'] as const)('%s requests settle into one notification, then later requests update it quietly', async (kind) => {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const closed: (string | undefined)[] = [];
    const restore = fakeNotifications(shown, closed);
    const key = endpointKey(currentEndpointId(), 'agent');
    const request = (id: string, command: string): ChatRequestSummary => ({
        requestId: id,
        itemId: id,
        kind: 'approval',
        createdAt: 1,
        approval: { toolName: 'Bash', subject: command, command, description: null, canAllowAlways: false }
    });

    // Awaited, since a chat is looked at once the statuses that came together are in.
    const wait = async (requests: ChatRequestSummary[]): Promise<void> => {
        if (kind === 'chat') {
            useChats.getState().status(key, chatInfoOf('agent', { status: 'needs-you', requests }));

            return;
        }

        useSessions.getState().setAgent(key, {
            kind: 'codex',
            status: 'needs-you',
            requests: requests.map<AgentRequest>((request) => ({
                id: request.requestId,
                source: '',
                kind: 'approval',
                toolName: 'Bash',
                title: null,
                text: request.approval?.command ?? '',
                createdAt: 1
            })),
            live: true,
            agentSessionId: 'cli',
            transcriptPath: null,
            updatedAt: 1
        });
    };

    const pack = useSettings.getState().soundPack;
    const played: string[] = [];
    const restoreSound = setSoundPorts({ play: async (url) => void played.push(url.slice(url.lastIndexOf('/sounds/'))), now: () => 0 });
    let stopNotifications = () => {};
    try {
        useSettings.setState({ soundPack: 'marimba-low' });
        useDocument.getState().load({ version: 3, rev: 1, name: 'Project', color: '#000', views: [{ kind, id: 'agent', name: 'Build', node: {} }] }, null);
        stopNotifications = startAgentNotifications();
        await wait([request('first', 'bun test')]);
        jest.advanceTimersByTime(400);
        await wait([request('first', 'bun test')]);
        await wait([request('first', 'bun test'), request('second', 'bun run check')]);
        // The sound is the one the wait began with, whatever a person changes while it settles.
        useSettings.setState({ soundPack: 'none' });
        expect(shown).toEqual([]);
        jest.advanceTimersByTime(599);
        expect(shown).toEqual([]);
        jest.advanceTimersByTime(1);
        await soundsSettled();
        expect(shown).toEqual([{ title: 'Build', options: { body: 'Wants to run: bun test (+1 more)', silent: true } }]);
        expect(closed).toEqual([]);
        expect(played).toEqual(['/sounds/marimba-low/rise.wav']);

        jest.advanceTimersByTime(10_000);
        await wait([request('first', 'bun test'), request('second', 'bun run check'), request('third', 'bun run build')]);
        // A notification that reused a tag would be taken away on macOS, so the one before it is closed instead.
        expect(shown).toEqual([
            { title: 'Build', options: { body: 'Wants to run: bun test (+1 more)', silent: true } },
            { title: 'Build', options: { body: 'Wants to run: bun test (+2 more)', silent: true } }
        ]);
        expect(closed).toEqual(['Wants to run: bun test (+1 more)']);
        await soundsSettled();
        expect(played).toHaveLength(1);
    } finally {
        stopNotifications();
        restoreSound();
        useSettings.setState({ soundPack: pack });
        useChats.getState().forget(key);
        useSessions.getState().forget(key);
        useDocument.getState().load(null, null);
        restore();
    }
});

test('a new wait after a quick resume gets its own full settle interval', async () => {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const restore = fakeNotifications(shown);
    const key = endpointKey(currentEndpointId(), 'agent');
    let stopNotifications = () => {};

    try {
        loadBuildTerminal();
        stopNotifications = startAgentNotifications();
        setStatus(key, 'needs-you');
        jest.advanceTimersByTime(400);
        setStatus(key, 'running');
        jest.advanceTimersByTime(200);
        setStatus(key, 'needs-you');
        jest.advanceTimersByTime(999);
        await soundsSettled();
        expect(shown).toEqual([]);
        jest.advanceTimersByTime(1);
        await soundsSettled();
        expect(shown).toHaveLength(1);
    } finally {
        stopNotifications();
        useSessions.getState().forget(key);
        useDocument.getState().load(null, null);
        restore();
    }
});

test('a snooze that runs out announces the wait again, one a person ended does not', async () => {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const restore = fakeNotifications(shown);
    const endpointId = currentEndpointId();
    const key = endpointKey(endpointId, 'agent');
    let now = 1_000_000;
    let stopNotifications = () => {};
    try {
        useSnoozes.setState({ byKey: {} });
        loadBuildTerminal();
        stopNotifications = startAgentNotifications(() => now);
        setStatus(key, 'needs-you');
        jest.advanceTimersByTime(1_000);
        await soundsSettled();
        expect(shown).toHaveLength(1);

        useSnoozes.getState().snooze(endpointId, 'agent', now + 60_000);
        useSnoozes.getState().unsnooze(endpointId, 'agent');
        jest.advanceTimersByTime(1_000);
        await soundsSettled();
        expect(shown).toHaveLength(1);

        useSnoozes.getState().snooze(endpointId, 'agent', now + 60_000);
        now += 60_000;
        useSnoozes.getState().prune(now);
        jest.advanceTimersByTime(1_000);
        await soundsSettled();
        expect(shown).toHaveLength(2);
    } finally {
        stopNotifications();
        useSessions.getState().forget(key);
        useSnoozes.setState({ byKey: {} });
        useDocument.getState().load(null, null);
        restore();
    }
});

test('a wait in quiet hours raises nothing, and the end of the hours announces it', async () => {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const restore = fakeNotifications(shown);
    const endpointId = currentEndpointId();
    const key = endpointKey(endpointId, 'agent');
    let now = DURING_QUIET_HOURS;
    const restoreHours = quietAtNoon();
    let stopNotifications = () => {};
    try {
        loadBuildTerminal();
        stopNotifications = startAgentNotifications(() => now);
        setStatus(key, 'needs-you');
        jest.advanceTimersByTime(1_000);
        await soundsSettled();
        expect(shown).toEqual([]);

        notifyRequested(endpointId, { projectId: 'project', viewId: 'agent', nodeId: 'agent', title: 'Build', body: 'Asked for.' });
        await soundsSettled();
        expect(shown).toHaveLength(1);

        now = new Date(2026, 10, 4, 13, 0).getTime();
        jest.advanceTimersByTime(30 * 60_000);
        jest.advanceTimersByTime(1_000);
        await soundsSettled();
        expect(shown).toHaveLength(2);
        expect(shown[1]).toEqual({ title: 'Build', options: { body: 'Needs you', silent: true } });
    } finally {
        stopNotifications();
        restoreHours();
        useSessions.getState().forget(key);
        useDocument.getState().load(null, null);
        restore();
    }
});

test('a wait that was answered during quiet hours is not announced when they end', async () => {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const restore = fakeNotifications(shown);
    const key = endpointKey(currentEndpointId(), 'agent');
    let now = DURING_QUIET_HOURS;
    const restoreHours = quietAtNoon();
    let stopNotifications = () => {};
    try {
        loadBuildTerminal();
        stopNotifications = startAgentNotifications(() => now);
        setStatus(key, 'needs-you');
        setStatus(key, 'running');
        now = new Date(2026, 10, 4, 13, 0).getTime();
        jest.advanceTimersByTime(30 * 60_000 + 1_000);
        await soundsSettled();
        expect(shown).toEqual([]);
    } finally {
        stopNotifications();
        restoreHours();
        useSessions.getState().forget(key);
        useDocument.getState().load(null, null);
        restore();
    }
});

test.each(['resume', 'snooze', 'remove', 'permission', 'visible', 'stop'] as const)('a pending notification is suppressed after %s', async (change) => {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const restore = fakeNotifications(shown);
    const endpointId = currentEndpointId();
    const key = endpointKey(endpointId, 'agent');
    let stopNotifications = () => {};

    try {
        loadBuildTerminal();
        stopNotifications = startAgentNotifications(() => 1_000);
        setStatus(key, 'needs-you');
        jest.advanceTimersByTime(400);

        switch (change) {
            case 'resume':
                setStatus(key, 'running');
                break;
            case 'snooze':
                useSnoozes.getState().snooze(endpointId, 'agent', 61_000);
                break;
            case 'remove':
                useDocument.getState().load(null, null);
                break;
            case 'permission':
                Object.defineProperty(Notification, 'permission', { value: 'denied' });
                break;
            case 'visible':
                useDocument.setState({ layout: { columns: [{ size: 1, cells: [{ viewId: 'agent', size: 1 }] }], focus: { column: 0, cell: 0 } } });
                Object.defineProperty(document, 'hasFocus', { value: () => true });
                break;
            case 'stop':
                stopNotifications();
                break;
        }

        jest.advanceTimersByTime(2_000);
        await soundsSettled();
        expect(shown).toEqual([]);
    } finally {
        stopNotifications();
        useSessions.getState().forget(key);
        useSnoozes.setState({ byKey: {} });
        useDocument.getState().load(null, null);
        restore();
    }
});

test('a notification goes with the node it is about', async () => {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const closed: (string | undefined)[] = [];
    const restore = fakeNotifications(shown, closed);
    const key = endpointKey(currentEndpointId(), 'agent');
    let stopNotifications = () => {};

    try {
        loadBuildTerminal();
        stopNotifications = startAgentNotifications();
        setStatus(key, 'needs-you');
        jest.advanceTimersByTime(1_000);
        await soundsSettled();
        expect(shown).toHaveLength(1);
        expect(closed).toEqual([]);

        useDocument.getState().load(null, null);
        useSessions.getState().forget(key);
        expect(closed).toEqual([shown[0]!.options.body]);
    } finally {
        stopNotifications();
        useSessions.getState().forget(key);
        useDocument.getState().load(null, null);
        restore();
    }
});

/* Notifications and sounds of one project with the nodes named, torn down by the returned function. */
function soundStage(views: { kind: 'chat' | 'terminal'; id: string }[]): {
    shown: { title: string; options: NotificationOptions }[];
    played: string[];
    clock: { now: number };
    stop: () => void;
} {
    const shown: { title: string; options: NotificationOptions }[] = [];
    const played: string[] = [];
    const clock = { now: 0 };
    const restore = fakeNotifications(shown);
    const before = useSettings.getState();
    const project = useProject.getState();
    const restoreSound = setSoundPorts({ play: recordPlayed(played), now: () => clock.now });

    useSettings.setState({ soundPack: 'marimba-low' });
    useProject.setState({ current: { projectId: 'atlas' } as never, currentEndpointId: currentEndpointId() });
    useDocument.getState().load(
        {
            version: 3,
            rev: 1,
            name: 'Project',
            color: '#000',
            views: views.map((view) => ({ ...view, name: view.id, node: view.kind === 'terminal' ? { provider: 'codex' } : {} }))
        },
        null
    );

    const stopNotifications = startAgentNotifications(() => clock.now);

    return {
        shown,
        played,
        clock,
        stop: () => {
            stopNotifications();
            restoreSound();
            useSettings.setState({ soundPack: before.soundPack, notifyEvents: before.notifyEvents, projectSounds: before.projectSounds });
            useProject.setState({ current: project.current, currentEndpointId: project.currentEndpointId });

            for (const view of views) {
                useSessions.getState().forget(endpointKey(currentEndpointId(), view.id));
                useChats.getState().forget(endpointKey(currentEndpointId(), view.id));
            }

            useSnoozes.setState({ byKey: {} });
            useDocument.getState().load(null, null);
            restore();
        }
    };
}

const EVERY_EVENT = { question: true, alert: true, limit: true, error: true, finished: true };

test('a turn that stops is announced with its own line and sound, and a usage limit is never also a finished turn', async () => {
    const stage = soundStage([
        { kind: 'terminal', id: 'build' },
        { kind: 'terminal', id: 'lint' },
        { kind: 'chat', id: 'review' }
    ]);
    const key = (id: string): string => endpointKey(currentEndpointId(), id);

    try {
        useSettings.setState({ notifyEvents: EVERY_EVENT });
        setStatus(key('build'), 'running');
        setStatus(key('build'), 'idle');
        setStatus(key('lint'), 'running');
        setStatus(key('lint'), 'error');
        useChats.getState().status(key('review'), chatInfoOf('review', { status: 'running' }));
        await Promise.resolve();
        useChats.getState().status(key('review'), chatInfoOf('review', { status: 'idle', limit: { kind: 'usage' } }));
        await soundsSettled();

        expect(stage.shown).toEqual([
            { title: 'build', options: { body: 'Finished', silent: true } },
            { title: 'lint', options: { body: 'Stopped with an error', silent: true } },
            { title: 'review', options: { body: 'Stopped on a usage limit', silent: true } }
        ]);
        expect(stage.played).toEqual(['marimba-low/trio.wav', 'marimba-low/knock.wav', 'marimba-low/fall.wav']);
    } finally {
        stage.stop();
    }
});

test('an idle chat whose turn failed is announced as an error, and one an overload stopped says so without the error sound', async () => {
    const stage = soundStage([
        { kind: 'chat', id: 'failed' },
        { kind: 'chat', id: 'busy' }
    ]);
    const status = async (id: string, patch: Parameters<typeof chatInfoOf>[1]): Promise<void> =>
        useChats.getState().status(endpointKey(currentEndpointId(), id), chatInfoOf(id, patch));

    try {
        useSettings.setState({ notifyEvents: EVERY_EVENT });
        await status('failed', { status: 'running' });
        await status('failed', { status: 'idle', failure: { at: 1, kind: 'error' } });
        await status('busy', { status: 'running' });
        await status('busy', { status: 'idle', failure: { at: 1, kind: 'overload' }, limit: { kind: 'overload' } });
        await soundsSettled();

        expect(stage.shown.map(({ title, options }) => [title, options?.body])).toEqual([
            ['failed', 'Stopped with an error'],
            ['busy', 'Stopped, the model is overloaded']
        ]);
    } finally {
        stage.stop();
    }
});

test('an event that is off raises nothing: a turn that stops, a wait and an alert', async () => {
    const stage = soundStage([{ kind: 'terminal', id: 'build' }]);
    const endpointId = currentEndpointId();
    const key = endpointKey(endpointId, 'build');

    try {
        useSettings.setState({ notifyEvents: { ...EVERY_EVENT, finished: false, question: false, alert: false } });
        setStatus(key, 'running');
        setStatus(key, 'idle');
        setStatus(key, 'needs-you');
        jest.advanceTimersByTime(1_000);
        notifyRequested(endpointId, { projectId: 'atlas', viewId: 'view', nodeId: 'node', title: 'Deploy', body: 'It is live.' });
        await soundsSettled();
        expect(stage.shown).toEqual([]);
        expect(stage.played).toEqual([]);
    } finally {
        stage.stop();
    }
});

test('a project sounds in its own pack, and one that plays nothing still raises its notification', async () => {
    const stage = soundStage([{ kind: 'terminal', id: 'build' }]);
    const key = endpointKey(currentEndpointId(), 'build');
    const project = endpointKey(currentEndpointId(), 'atlas');

    try {
        useSettings.setState({ notifyEvents: EVERY_EVENT, projectSounds: { [project]: { pack: 'kalimba' } } });
        setStatus(key, 'running');
        setStatus(key, 'idle');
        await soundsSettled();
        expect(stage.played).toEqual(['kalimba/trio.wav']);

        useSettings.setState({ projectSounds: { [project]: { pack: 'none' } } });
        stage.clock.now = 5_000;
        setStatus(key, 'running');
        setStatus(key, 'idle');
        await soundsSettled();
        expect(stage.shown).toHaveLength(2);
        expect(stage.played).toHaveLength(1);
    } finally {
        stage.stop();
    }
});

test.each(['in sight', 'snoozed', 'quiet hours'] as const)('a turn that stops plays nothing for a node %s', async (why) => {
    const stage = soundStage([{ kind: 'terminal', id: 'build' }]);
    const endpointId = currentEndpointId();
    const key = endpointKey(endpointId, 'build');
    let restoreHours = () => {};

    try {
        useSettings.setState({ notifyEvents: EVERY_EVENT });
        setStatus(key, 'running');

        switch (why) {
            case 'in sight':
                useDocument.setState({ layout: { columns: [{ size: 1, cells: [{ viewId: 'build', size: 1 }] }], focus: { column: 0, cell: 0 } } });
                Object.defineProperty(document, 'hasFocus', { value: () => true });
                break;
            case 'snoozed':
                useSnoozes.getState().snooze(endpointId, 'build', 61_000);
                break;
            case 'quiet hours':
                stage.clock.now = DURING_QUIET_HOURS;
                restoreHours = quietAtNoon();
                break;
        }

        setStatus(key, 'idle');
        await soundsSettled();
        expect(stage.shown).toEqual([]);
        expect(stage.played).toEqual([]);
    } finally {
        restoreHours();
        stage.stop();
    }
});

test('an alert someone asked for sounds in the pack of its own project', async () => {
    const stage = soundStage([{ kind: 'terminal', id: 'build' }]);
    const endpointId = currentEndpointId();
    const claimed: string[] = [];
    const restoreSound = setSoundPorts({
        play: recordPlayed(stage.played),
        now: () => 0,
        claim: async (tag) => claimed.push(tag) === 1
    });

    try {
        useSettings.setState({ notifyEvents: EVERY_EVENT, projectSounds: { [endpointKey(endpointId, 'other')]: { pack: 'vibes' } } });
        notifyRequested(endpointId, { projectId: 'other', viewId: 'view', nodeId: 'node', title: 'Deploy', body: 'It is live.' });
        await soundsSettled();
        expect(stage.played).toEqual(['vibes/chime.wav']);
        expect(claimed).toEqual([`ruimte-requested-${endpointId}-node-It is live.`]);
    } finally {
        restoreSound();
        stage.stop();
    }
});

test('a notification of an extension stays away in quiet hours or while alerts are off', async () => {
    const stage = soundStage([{ kind: 'terminal', id: 'build' }]);
    const before = useSettings.getState();
    const notice = { id: 'acme.builds', name: 'Builds', projectId: 'atlas', viewId: 'view', nodeId: 'node', title: 'Ruimte needs an update', body: 'Now.' };
    const at = new Date(2026, 11, 22, 12, 0).getTime();
    const tell = async (body: string): Promise<void> => {
        notifyFromExtension(currentEndpointId(), { ...notice, body }, at);
        await soundsSettled();
    };

    try {
        useSettings.setState({ notifyEvents: EVERY_EVENT, quietHoursOn: false });
        await tell('Shown.');
        useSettings.setState({ quietHoursOn: true, quietHoursDays: [1, 2, 3, 4, 5, 6, 7], quietHoursStart: '11:00', quietHoursEnd: '13:00' });
        await tell('Quiet.');
        useSettings.setState({ quietHoursOn: false, notifyEvents: { ...EVERY_EVENT, alert: false } });
        await tell('Off.');

        // Its title is in the words of the person's language, which only the DOM tests load.
        expect(stage.shown.map(({ options }) => options)).toEqual([{ body: 'Shown.', silent: true }]);
    } finally {
        useSettings.setState({
            quietHoursOn: before.quietHoursOn,
            quietHoursDays: before.quietHoursDays,
            quietHoursStart: before.quietHoursStart,
            quietHoursEnd: before.quietHoursEnd
        });
        stage.stop();
    }
});

test('a click on a notification of an extension opens the panel it names, and without one only its project', async () => {
    const stage = soundStage([{ kind: 'terminal', id: 'build' }]);
    const raised: Notification[] = [];
    const Shown = globalThis.Notification;
    const switched = spyOn(actionPort, 'perform').mockImplementation(async () => ({}) as never);
    const panel = useUi.getState().panel;
    const at = new Date(2026, 11, 22, 12, 0).getTime();
    const click = async (notice: { panel?: string; body: string }): Promise<void> => {
        notifyFromExtension(currentEndpointId(), { id: 'acme.hours', name: 'Hours', projectId: 'atlas', title: 'Your week', ...notice }, at);
        await soundsSettled();
        raised.at(-1)?.onclick?.(new Event('click'));
        await soundsSettled();
    };

    // Put back with the rest of the stage.
    Object.defineProperty(globalThis, 'Notification', {
        configurable: true,
        value: class extends Shown {
            constructor(title: string, options?: NotificationOptions) {
                super(title, options);
                raised.push(this);
            }
        }
    });

    try {
        useSettings.setState({ notifyEvents: EVERY_EVENT, quietHoursOn: false });
        await click({ body: 'No panel.' });

        expect(switched.mock.calls).toEqual([['project.switch', { endpointId: currentEndpointId(), projectId: 'atlas' }]]);
        expect(useUi.getState().panel).toEqual(panel);

        await click({ body: 'A panel.', panel: 'week' });

        expect(useUi.getState().panel).toMatchObject({ open: true, kind: 'extension:acme.hours/week' });
    } finally {
        useUi.setState({ panel });
        switched.mockRestore();
        stage.stop();
    }
});

test('every alert of a node gets a notification of its own, and one another window claimed raises nothing here', async () => {
    const stage = soundStage([{ kind: 'terminal', id: 'build' }]);
    const endpointId = currentEndpointId();
    const claims = [true, true, false];
    const restoreSound = setSoundPorts({
        play: recordPlayed(stage.played),
        now: () => stage.clock.now,
        claim: async () => claims.shift() ?? false
    });
    const alert = (body: string): void => notifyRequested(endpointId, { projectId: 'atlas', viewId: 'view', nodeId: 'node', title: 'Deploy', body });

    try {
        useSettings.setState({ notifyEvents: EVERY_EVENT });
        alert('Migrations ran.');
        await soundsSettled();
        stage.clock.now = 5_000;
        alert('It is live.');
        await soundsSettled();
        stage.clock.now = 10_000;
        alert('Claimed by another window.');
        await soundsSettled();

        expect(stage.shown).toEqual([
            { title: 'Deploy', options: { body: 'Migrations ran.', silent: true } },
            { title: 'Deploy', options: { body: 'It is live.', silent: true } }
        ]);
        expect(stage.played).toEqual(['marimba-low/chime.wav', 'marimba-low/chime.wav']);
    } finally {
        restoreSound();
        stage.stop();
    }
});

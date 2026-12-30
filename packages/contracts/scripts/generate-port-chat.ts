import { resolve } from 'node:path';
import { ChatItemSchema, activeSubagents, notResumedNote, taskIdOfRow, toolFileEdit, type ChatItem } from '@adecore/agent-contracts';
import { packageDirectory, writeGenerated } from '../../../apps/ios/Scripts/generated.ts';
import { adecore, adecoreDependency, compactFixture, pickBy, seeded } from './adecore-port.ts';

/*
 * The cases the phone's chat is held to, with the answer the desktop's chat logic in `@adecore/agents-react` gives:
 * the rows a thread is drawn as, the sentences of a run of calls, the marks of a tool, and the files a call changes.
 */
const destination = resolve(import.meta.dir, '../../../apps/ios/Tests/Fixtures/ports-chat.json');

interface TimelineRow {
    kind: string;
    id: string;
    [key: string]: unknown;
}

interface Options {
    expandedGroups: Set<string>;
    expandedTurns: Set<string>;
    expandedSubagents: Set<string>;
    activeTurnId: string | null;
    forkedTurns?: Set<string>;
    openCalls?: Set<string>;
    hideTools?: boolean;
}

const root = packageDirectory('@adecore/agents-react', resolve(import.meta.dir, '../../../apps/client/package.json'));
const chatLogic = `${root}/dist/chat/logic`;

const { default: i18next } = await adecoreDependency<{ default: { init(options: unknown): Promise<unknown> } }>('i18next', '@adecore/agents-react');
const { default: agentChat } = await adecore<{ default: Record<string, unknown> }>(`${root}/dist/locales/en/agent-chat.js`);

await i18next.init({ lng: 'en', fallbackLng: 'en', ns: ['agent-chat'], resources: { en: { 'agent-chat': agentChat } }, interpolation: { escapeValue: false } });

const timelineLogic = await adecore<{
    deriveTimelineRows(items: ChatItem[], options: Options): TimelineRow[];
    summarizeGroup(tools: ChatItem[]): string;
    turnCounts(items: ChatItem[]): Record<string, unknown>;
}>(`${chatLogic}/timeline.js`);

const { agentsRefused, limitRowsOf } = await adecore<{
    agentsRefused(failures: unknown[]): number | null;
    limitRowsOf(rows: TimelineRow[]): ReadonlyMap<string, string>;
}>(`${chatLogic}/limit-run.js`);

let clock = 1000;

function base(id: string, turnId: string | null): { id: string; createdAt: number; turnId: string | null } {
    clock += 10;

    return { id, createdAt: clock, turnId };
}

type Fields = Record<string, unknown>;

function turn(id: string, state: 'running' | 'done' | 'aborted' | 'error' = 'done', extra: Fields = {}): Fields {
    return {
        ...base(id, id),
        kind: 'turn',
        state,
        endedAt: state === 'running' ? null : clock + 12_400,
        costUsd: 0,
        ...extra
    };
}

function user(id: string, turnId: string | null = 't1', text = 'do it'): Fields {
    return { ...base(id, turnId), kind: 'user', text };
}

function reply(id: string, turnId: string | null = 't1', text = 'Done.', extra: Fields = {}): Fields {
    return {
        ...base(id, turnId),
        kind: 'assistant',
        text,
        streaming: false,
        ...extra
    };
}

function thinking(id: string, turnId: string | null = 't1', text = 'Looking at the entry first.', extra: Fields = {}): Fields {
    return {
        ...base(id, turnId),
        kind: 'thinking',
        text,
        streaming: false,
        endedAt: null,
        ...extra
    };
}

function tool(id: string, name = 'Read', input: unknown = { file_path: 'a.ts' }, state = 'done', turnId: string | null = 't1', extra: Fields = {}): Fields {
    return {
        ...base(id, turnId),
        kind: 'tool',
        toolUseId: id,
        name,
        input,
        output: null,
        state,
        parentToolUseId: null,
        ...extra
    };
}

function agent(id: string, turnId: string | null = 't1', extra: Fields = {}): Fields {
    return {
        ...base(id, turnId),
        kind: 'subagent',
        toolUseId: `use-${id}`,
        description: 'Look around',
        subagentType: null,
        prompt: null,
        background: false,
        status: 'done',
        startedAt: clock,
        finishedAt: clock + 100,
        summary: null,
        result: null,
        usage: null,
        lastTool: null,
        itemsTruncated: false,
        ...extra
    };
}

function note(id: string, turnId: string | null = 't1', extra: Fields = {}): Fields {
    return {
        ...base(id, turnId),
        kind: 'note',
        level: 'info',
        text: 'Noted.',
        ...extra
    };
}

function approval(id: string, decision: string, toolUseId: string | null, turnId: string | null = 't1'): Fields {
    return {
        ...base(id, turnId),
        kind: 'approval',
        requestId: `request-${id}`,
        toolUseId,
        toolName: 'Bash',
        input: null,
        description: null,
        canAllowAlways: false,
        decision
    };
}

function question(id: string, state: string, turnId: string | null = 't1', asked = 'Which one?'): Fields {
    return {
        ...base(id, turnId),
        kind: 'question',
        requestId: `request-${id}`,
        questions: [{ id: 'q', header: '', question: asked, choices: [], multiSelect: false }],
        answers: null,
        state
    };
}

function compaction(id: string, turnId: string | null = 't1'): Fields {
    return { ...base(id, turnId), kind: 'compaction', preTokens: 1200 };
}

function edit(id: string, path = 'a.ts', turnId: string | null = 't1', state = 'done'): Fields {
    return tool(id, 'Edit', { file_path: path, old_string: 'x', new_string: 'y' }, state, turnId);
}

const diff = { files: [{ path: 'a.ts', kind: 'update', added: 1, deleted: 0, diff: '@@\n-a\n+b\n' }], truncated: false };

interface TimelineCase {
    name: string;
    items: Fields[];
    activeTurnId?: string;
    expandedTurns?: string[];
    /* The groups a person opened or closed, by the id that toggles them. */
    expandedGroups?: string[];
    openCalls?: string[];
    hideTools?: boolean;
    forkedTurns?: string[];
}

const timelineCases: TimelineCase[] = [];

function add(name: string, items: Fields[], extra: Partial<TimelineCase> = {}): void {
    timelineCases.push({ name, items, ...extra });
}

add('a settled turn folds its work behind the label', [turn('t1'), user('u1'), tool('r1'), tool('r2', 'Read', { file_path: 'b.ts' }), reply('a1')]);
add('the same turn opened', [turn('t1'), user('u1'), tool('r1'), tool('r2'), reply('a1')], { expandedTurns: ['t1'] });
add('a turn of an answer only has no fold', [turn('t1'), user('u1'), reply('a1')]);
add('a turn of only tools folds all of them', [turn('t1'), user('u1'), tool('r1'), tool('b1', 'Bash', { command: 'ls' })]);
add(
    'a run of calls splits where a thought or a note sits between',
    [turn('t1'), user('u1'), tool('r1'), thinking('th1'), tool('r2'), note('n1'), tool('r3'), reply('a1')],
    { expandedTurns: ['t1'] }
);
add('steering splits the conversation inside a turn', [
    turn('t1'),
    user('u1'),
    tool('r1'),
    reply('a1', 't1', 'First.'),
    user('u2'),
    tool('r2'),
    reply('a2', 't1', 'Second.')
]);
add('work after the last answer folds and the answer stays in sight', [turn('t1'), user('u1'), reply('a1'), tool('r1')]);
add('an empty reply that no longer streams has no row', [turn('t1'), user('u1'), reply('a0', 't1', ''), tool('r1'), reply('a1')]);
add('a reply of only whitespace has no row and closes nothing', [turn('t1'), user('u1'), tool('r1'), reply('a1'), tool('r2'), reply('a2', 't1', '  \n')]);

const longAnswer = `The review found three problems. ${'The parser drops a trailing comment and the lexer reads a stray brace. '.repeat(4)}`;

add('a long answer stays in sight beside a short wrap-up after it', [
    turn('t1'),
    user('u1'),
    tool('r1'),
    reply('a1', 't1', longAnswer),
    tool('b1', 'Bash', { command: 'link' }),
    reply('a2', 't1', 'Watching #12.')
]);
add('a short answer before a short wrap-up folds', [
    turn('t1'),
    user('u1'),
    tool('r1'),
    reply('a1', 't1', 'Short note.'),
    tool('b1', 'Bash', {}),
    reply('a2', 't1', 'Watching #12.')
]);
add('the answer stays in sight above an answered question', [turn('t1'), user('u1'), tool('r1'), reply('a1'), question('q1', 'answered')]);
add('the reply marked final closes the turn and commentary folds', [
    turn('t1'),
    user('u1'),
    reply('c1', 't1', 'Reading the parser first.', { phase: 'commentary' }),
    tool('r1'),
    reply('a1', 't1', 'The parser is fixed.', { phase: 'final_answer' }),
    reply('c2', 't1', 'Cleaning up.', { phase: 'commentary' }),
    tool('r2', 'Bash', {})
]);
add('commentary alone closes nothing', [turn('t1'), user('u1'), reply('c1', 't1', longAnswer, { phase: 'commentary' }), tool('r1')]);
add('a reply after the final answer folds', [
    turn('t1'),
    user('u1'),
    reply('n1', 't1', 'I will read it.'),
    tool('r1'),
    reply('a1', 't1', 'Done.', { phase: 'final_answer' }),
    reply('n2', 't1', 'One more thing.')
]);
add('a short final answer keeps the long final answer before it', [
    turn('t1'),
    user('u1'),
    reply('a1', 't1', longAnswer, { phase: 'final_answer' }),
    reply('n1', 't1', longAnswer),
    tool('r1'),
    reply('a2', 't1', 'Done.', { phase: 'final_answer' })
]);
add(
    'the same wrap-up opened',
    [turn('t1'), user('u1'), tool('r1'), reply('a1', 't1', longAnswer), tool('b1', 'Bash', {}), note('n1'), reply('a2', 't1', 'Watching #12.')],
    {
        expandedTurns: ['t1']
    }
);
add('a note after the closing answer stays in sight and one before it folds', [
    turn('t1'),
    user('u1'),
    note('n1'),
    tool('r1'),
    reply('a1'),
    note('n2'),
    tool('r2')
]);
add('a streaming empty reply keeps its row', [turn('t1', 'running'), user('u1'), reply('a1', 't1', '', { streaming: true })], { activeTurnId: 't1' });

for (const decision of ['deny', 'allow', 'allow-always', 'cancelled', 'pending']) {
    add(`a turn ends on a call that was ${decision}`, [
        turn('t1'),
        user('u1'),
        tool('r1'),
        reply('a1', 't1', 'I will do it.'),
        tool('c1', 'Change', {}, 'error'),
        approval('p1', decision, 'c1')
    ]);
}

add('a refused call without a tool use id', [turn('t1'), user('u1'), tool('r1'), reply('a1'), approval('p1', 'deny', null)]);
add('pending questions stay out and answered ones show', [turn('t1'), user('u1'), question('q1', 'pending'), question('q2', 'answered'), reply('a1')]);
add('an image after the closing answer stays with it', [turn('t1'), user('u1'), tool('r1'), reply('a1'), tool('image', 'ImageGeneration', {})]);
add('an image before the answer stands in the fold', [turn('t1'), user('u1'), tool('r1'), tool('image', 'ImageGeneration', {}), tool('r2'), reply('a1')]);
add('a running image', [turn('t1', 'running'), user('u1'), tool('image', 'ImageGeneration', {}, 'running')], { activeTurnId: 't1' });

for (const status of ['running', 'done', 'failed']) {
    for (const background of [false, true]) {
        add(`a ${background ? 'background ' : ''}subagent that is ${status} in a settled turn`, [
            turn('t1'),
            user('u1'),
            tool('r1'),
            agent('sa1', 't1', { status, background }),
            reply('a1')
        ]);
    }
}

add('a subagent after the closing answer', [turn('t1'), user('u1'), tool('r1'), reply('a1'), agent('sa1')]);
add('a turn of a subagent only has no fold', [turn('t1'), agent('sa1')]);
add('a subagent carries its own work and the agents it opened', [
    turn('t1'),
    user('u1'),
    agent('sa1', 't1', { toolUseId: 'spawn' }),
    tool('c1', 'Read', { file_path: 'x' }, 'done', 't1', { parentToolUseId: 'spawn' }),
    reply('c2', 't1', 'inside', { parentToolUseId: 'spawn' }),
    agent('sa2', 't1', { toolUseId: 'inner', parentToolUseId: 'spawn' }),
    tool('c3', 'Bash', { command: 'ls' }, 'done', 't1', { parentToolUseId: 'inner' }),
    reply('a1')
]);
add('a subagent whose parent is unknown has no row of its own place', [
    turn('t1'),
    user('u1'),
    tool('c1', 'Read', {}, 'done', 't1', { parentToolUseId: 'gone' }),
    reply('a1')
]);
add('rows of agents that name each other end at the depth', [
    turn('t1'),
    agent('sa1', 't1', { toolUseId: 'one', parentToolUseId: 'two' }),
    agent('sa2', 't1', { toolUseId: 'two', parentToolUseId: 'one' })
]);

const nested: Fields[] = [turn('t1'), agent('root', 't1', { toolUseId: 'l0' })];

for (let level = 1; level <= 10; level += 1) {
    nested.push(agent(`level-${level}`, 't1', { toolUseId: `l${level}`, parentToolUseId: `l${level - 1}` }));
}

add('agents ten deep stop being drawn at eight', nested);
add('a running workflow stands in a settled turn', [
    turn('t1'),
    user('u1'),
    tool('r1'),
    tool('w1', 'Workflow', {}, 'running', 't1', { workflow: { name: 'flow', phases: [], agents: [] } }),
    reply('a1')
]);
add('a settled workflow folds', [
    turn('t1'),
    user('u1'),
    tool('r1'),
    tool('w1', 'Workflow', {}, 'done', 't1', { workflow: { name: 'flow', phases: [], agents: [] } }),
    reply('a1')
]);
add('a compaction stays out of the fold', [turn('t1'), user('u1'), tool('r1'), compaction('c1'), reply('a1')]);
add('a turn that only compacted shows its divider and no fold', [turn('t1'), compaction('c1')]);
add('a handback call reads as a report', [turn('t1'), user('u1'), tool('r1'), tool('h1', 'SubagentHandback', { message: 'All done.' }), reply('a1')]);
add('a handback without a message stays a call', [turn('t1'), user('u1'), tool('h1', 'SubagentHandback', {}), reply('a1')]);

add('edits make a changed files card', [turn('t1'), user('u1'), edit('e1'), edit('e2', 'b.ts'), reply('a1')]);
add('a failed edit makes no card', [turn('t1'), user('u1'), edit('e1', 'a.ts', 't1', 'error'), reply('a1')]);
add('an edit that is still running makes no card', [turn('t1'), user('u1'), edit('e1', 'a.ts', 't1', 'running'), reply('a1')]);
add('a checkpoint without a diff or edits makes no card', [turn('t1', 'done', { checkpoint: 'tree' }), user('u1'), tool('r1'), reply('a1')]);
add('a checkpoint with edits makes a card', [turn('t1', 'done', { checkpoint: 'tree' }), user('u1'), edit('e1'), reply('a1')]);
add('a checkpoint diff makes a card without edits', [turn('t1', 'done', { checkpoint: 'tree', checkpointDiff: diff }), user('u1'), tool('r1'), reply('a1')]);
add('an empty checkpoint diff hides the edits', [
    turn('t1', 'done', { checkpoint: 'tree', checkpointDiff: { files: [], truncated: false } }),
    user('u1'),
    edit('e1'),
    reply('a1')
]);
add('a diff held back makes a card', [turn('t1', 'done', { checkpointDiff: diff, checkpointDiffRef: { id: 'r', bytes: 1 } }), user('u1'), reply('a1')]);
add('a Write and a MultiEdit are edits too', [
    turn('t1'),
    user('u1'),
    tool('w1', 'Write', { file_path: 'a.ts', content: 'x' }),
    tool('m1', 'MultiEdit', { file_path: 'b.ts', edits: [{ old_string: 'a', new_string: 'b' }] }),
    reply('a1')
]);
add('a patch with changes of its own is an edit', [
    turn('t1'),
    user('u1'),
    tool('p1', 'ApplyPatch', {}, 'done', 't1', { changes: [{ path: 'a.ts', kind: 'update', diff: '@@\n-a\n+b\n' }] }),
    reply('a1')
]);

add('forks hang under a turn', [turn('t1'), user('u1'), reply('a1')], { forkedTurns: ['t1'] });
add('a running turn has no forks', [turn('t1', 'running'), user('u1')], { forkedTurns: ['t1'], activeTurnId: 't1' });

add('an agent turn says why it started', [turn('t1'), user('u1'), reply('a1'), turn('t2', 'done', { origin: 'agent', label: 'Found it' }), reply('a2', 't2')]);
add('an agent turn without a label continues', [turn('t1', 'done', { origin: 'agent' }), reply('a1')]);
add('an agent turn woken by tasks', [turn('t1', 'done', { origin: 'agent', taskIds: ['x', 'y'], label: 'Build, Test' }), reply('a1')]);
add('an agent turn woken by tasks without a label', [turn('t1', 'done', { origin: 'agent', taskIds: ['x'] }), reply('a1')]);
add('an agent turn woken by a subagent', [turn('t1', 'done', { origin: 'agent', label: 'Report', taskToolUseId: 'use-sa1' }), reply('a1')]);
add('an agent turn woken by a background command', [turn('t1', 'done', { origin: 'agent', label: 'Dev server' }), reply('a1')]);
add('an agent turn woken by messages with the messages above it', [
    note('m1', null, { message: { from: 'node-a', title: 'A', text: 'hi' } }),
    note('m2', null, { message: { from: 'node-b', title: 'B', text: 'hey' } }),
    turn('t1', 'done', { origin: 'agent', messageFrom: ['node-a', 'node-b'] }),
    reply('a1')
]);
add('an agent turn woken by messages that are not all above it', [
    note('m1', null, { message: { from: 'node-a', title: 'A', text: 'hi' } }),
    turn('t1', 'done', { origin: 'agent', messageFrom: ['node-a', 'node-b'], label: 'A, B' }),
    reply('a1')
]);
add('a message note outside any turn', [note('m1', null, { message: { from: 'node-a', title: 'A', text: 'hi' } }), user('u1', null), reply('a1', null)]);

function selection(model: string, effort?: string): Fields {
    return { model, options: effort === undefined ? {} : { effort } };
}

add('a selection switch stands above the turn that ran on it', [
    turn('t1', 'done', { selection: selection('opus', 'low') }),
    user('u1', 't1'),
    turn('t2', 'done', { selection: selection('opus', 'low') }),
    user('u2', 't2'),
    turn('t3', 'done', { selection: selection('sonnet', 'low') }),
    user('u3', 't3'),
    turn('t4', 'done'),
    user('u4', 't4'),
    turn('t5', 'done', { selection: selection('sonnet', 'high') }),
    user('u5', 't5')
]);

add('a stopped turn by the person', [turn('t1', 'aborted'), user('u1'), tool('r1'), reply('a1')]);
add('a stopped turn by the machine', [
    turn('t1', 'aborted'),
    user('u1'),
    tool('r1'),
    note('n1', 't1', { level: 'warning', text: notResumedNote('the machine restarted') })
]);
add('a stopped turn by the machine keeps its last answer', [
    turn('t1', 'aborted'),
    user('u1'),
    reply('a1', 't1', 'Partial.'),
    tool('r1'),
    note('n1', 't1', { level: 'warning', text: notResumedNote('gone') })
]);
add('a stopped turn with an ordinary warning note', [
    turn('t1', 'aborted'),
    user('u1'),
    tool('r1'),
    note('n1', 't1', { level: 'warning', text: 'Something else.' })
]);
add('a failed turn', [turn('t1', 'error'), user('u1'), tool('r1')]);
add('a turn that took an hour', [turn('t1', 'done', { endedAt: 1000 + 3_725_000, createdAt: 1000 }), user('u1'), tool('r1'), reply('a1')]);
add('a turn that took a moment', [turn('t1', 'done', { endedAt: 1100, createdAt: 1000 }), user('u1'), tool('r1'), reply('a1')]);

add('items without a turn show as they are', [user('u1', null), tool('r1', 'Read', {}, 'done', null), reply('a1', null), note('n1', null)]);
add('a subagent without a turn', [agent('sa1', null), reply('a1', null)]);
add('notes around the work', [turn('t1'), note('n1'), user('u1'), note('n2'), tool('r1'), note('n3'), reply('a1'), note('n4')]);
add('a thought is a row of its own in a settled turn', [turn('t1'), user('u1'), thinking('th1'), tool('r1'), thinking('th2'), reply('a1')], {
    expandedTurns: ['t1']
});

add(
    'a running turn with calls',
    [
        turn('t1', 'running'),
        user('u1'),
        tool('b1', 'Bash', { command: 'ls' }),
        tool('b2', 'Bash', { command: 'pwd' }, 'running'),
        tool('b3', 'Bash', { command: 'who' })
    ],
    { activeTurnId: 't1' }
);
add('a running turn streaming an answer', [turn('t1', 'running'), user('u1'), tool('r1'), reply('a1', 't1', 'Working', { streaming: true })], {
    activeTurnId: 't1'
});
add(
    'a running turn with a thought over a running image',
    [turn('t1', 'running'), user('u1'), thinking('th1'), tool('r1'), tool('image', 'ImageGeneration', {}, 'running')],
    { activeTurnId: 't1' }
);
add(
    'a running turn with a thought and a running image right after it',
    [turn('t1', 'running'), user('u1'), thinking('th1'), tool('image', 'ImageGeneration', {}, 'running')],
    { activeTurnId: 't1' }
);
add(
    'a newer thought came after the image',
    [turn('t1', 'running'), user('u1'), thinking('th1'), tool('r1'), tool('image', 'ImageGeneration', {}, 'running'), thinking('th2')],
    { activeTurnId: 't1' }
);
add('an empty thought stays put', [turn('t1', 'running'), user('u1'), thinking('th1', 't1', ''), tool('r1'), tool('image', 'ImageGeneration', {}, 'running')], {
    activeTurnId: 't1'
});
add('a thought with only a subagent call after it', [turn('t1', 'running'), user('u1'), thinking('th1'), agent('sa1', 't1', { status: 'running' })], {
    activeTurnId: 't1'
});
add(
    'a running turn with a running workflow',
    [turn('t1', 'running'), user('u1'), thinking('th1'), tool('w1', 'Workflow', {}, 'running', 't1', { workflow: { name: 'flow', phases: [], agents: [] } })],
    { activeTurnId: 't1' }
);
add(
    'an earlier turn and a running one',
    [turn('t1'), user('u1'), tool('r1'), reply('a1'), turn('t2', 'running'), user('u2'), tool('r2', 'Read', {}, 'running', 't2')],
    { activeTurnId: 't2' }
);
add('a running turn with a pending approval', [turn('t1', 'running'), user('u1'), approval('p1', 'pending', null), approval('p2', 'allow', null)], {
    activeTurnId: 't1'
});

/* The to-do list an agent sends whole at every change, one row per turn. */
function todos(id: string, written: [string, string][] | unknown, turnId = 't1', extra: Fields = {}): Fields {
    const list = Array.isArray(written) ? written.map((entry) => (Array.isArray(entry) ? { content: entry[0], status: entry[1] } : entry)) : written;

    return tool(id, 'TodoWrite', { todos: list }, 'done', turnId, extra);
}

const begun: [string, string][] = [
    ['Read', 'in_progress'],
    ['Fix', 'pending']
];
const halfway: [string, string][] = [
    ['Read', 'completed'],
    ['Fix', 'in_progress']
];
const finished: [string, string][] = [
    ['Read', 'completed'],
    ['Fix', 'completed']
];

add('a to-do list that a running turn updates', [turn('t1', 'running'), user('u1'), todos('l1', begun), tool('r1'), todos('l2', halfway), tool('r2')], {
    activeTurnId: 't1'
});
add('a to-do list that finished with its turn', [turn('t1'), user('u1'), tool('r1'), todos('l1', begun), tool('r2'), todos('l2', finished), reply('a1')]);
add('a to-do list a turn stopped halfway in', [turn('t1', 'aborted'), user('u1'), todos('l1', begun), tool('r1'), todos('l2', halfway)]);
add('a to-do list that was cleared', [turn('t1'), user('u1'), todos('l1', begun), tool('r1'), todos('l2', []), reply('a1')]);
add('a to-do list of a sub-agent', [turn('t1'), user('u1'), todos('l1', begun, 't1', { parentToolUseId: 'use-x' }), reply('a1')]);
add('a to-do list nobody can read', [turn('t1'), user('u1'), todos('l1', [{ content: ' ' }, 3]), reply('a1')]);
add('a to-do list of its own in every turn', [
    turn('t1'),
    user('u1'),
    todos('l1', finished),
    reply('a1'),
    turn('t2'),
    user('u2', 't2'),
    todos('l2', begun, 't2'),
    reply('a2', 't2')
]);

/* A run of calls under the thought that led to it, and what a person opened in it. */
function run(): Fields[] {
    return [turn('t1'), user('u1'), thinking('th1'), tool('r1'), tool('g1', 'Grep', { pattern: 'x' }), reply('a1')];
}

function single(): Fields[] {
    return [turn('t1'), user('u1'), tool('r1'), reply('m1', 't1', 'Next.'), tool('r2'), tool('r3'), reply('a1')];
}

add('a thought titles the calls it led to', run(), { expandedTurns: ['t1'] });
add('a group a person opened lists its calls', run(), { expandedTurns: ['t1'], expandedGroups: ['group-r1'] });
add('a group with an open call stands open', run(), { expandedTurns: ['t1'], openCalls: ['g1'] });
add('a group with an open call that a person closed', run(), { expandedTurns: ['t1'], openCalls: ['g1'], expandedGroups: ['group-r1:open'] });
add('two open calls hold no group of their own', run(), { expandedTurns: ['t1'], openCalls: ['r1', 'g1'] });
add('an opened group with one open call', run(), { expandedTurns: ['t1'], openCalls: ['g1'], expandedGroups: ['group-r1'] });
add('a single call is a line of its own', single(), { expandedTurns: ['t1'], openCalls: ['r1'] });
add('tool lines left out', run(), { expandedTurns: ['t1'], hideTools: true });
add('tool lines left out of a turn that only ran tools', [turn('t1'), user('u1'), tool('r1'), tool('r2')], { expandedTurns: ['t1'], hideTools: true });
add('a thought without words titles nothing', [turn('t1'), user('u1'), thinking('th1', 't1', ' '), tool('r1'), reply('a1')], { expandedTurns: ['t1'] });
add('two thoughts in a row', [turn('t1'), user('u1'), thinking('th1'), thinking('th2'), tool('r1'), reply('a1')], { expandedTurns: ['t1'] });
add('a thought that still streams stands by itself', [turn('t1', 'running'), user('u1'), tool('r1'), thinking('th1', 't1', 'Hm', { streaming: true })], {
    activeTurnId: 't1'
});
add('a group with a failed call stays closed', [turn('t1'), user('u1'), tool('r1'), tool('b1', 'Bash', { command: 'x' }, 'error'), reply('a1')], {
    expandedTurns: ['t1']
});
add('a call that was cut off is no error', [turn('t1', 'aborted'), user('u1'), tool('b1', 'Bash', { command: 'x' }, 'error', 't1', { stopped: true })]);
add('a sub-agent that was stopped is no error', [
    turn('t1'),
    user('u1'),
    agent('sa1', 't1', { status: 'failed', stopped: true }),
    agent('sa2', 't1', { status: 'failed' }),
    tool('r1'),
    reply('a1')
]);
add('a failed task counts as a task and an error', [
    turn('t1'),
    user('u1'),
    agent('task-x', 't1', { status: 'failed', origin: 'ruimte' }),
    tool('r1'),
    reply('a1')
]);

function ask(id: string, input: unknown, state = 'done'): Fields {
    return tool(id, 'AskUserQuestion', input, state);
}

add('the call of a question draws no line of its own', [
    turn('t1'),
    user('u1'),
    tool('r1'),
    ask('c1', { questions: [{ question: 'Which one?' }] }),
    question('q1', 'answered'),
    reply('a1')
]);
add('the call of one question of a plain API', [turn('t1'), user('u1'), ask('c1', { question: 'Which one?' }), question('q1', 'answered'), reply('a1')]);
add('a call that failed before it asked keeps its line', [
    turn('t1'),
    user('u1'),
    ask('c1', { questions: [{ question: 'Another?' }] }, 'error'),
    question('q1', 'answered'),
    reply('a1')
]);
add('a call that asked nothing keeps its line', [turn('t1'), user('u1'), ask('c1', { questions: [] }), question('q1', 'answered'), reply('a1')]);
add('a question that waits', [turn('t1', 'running'), user('u1'), tool('r1'), ask('c1', { question: 'Which one?' }, 'running'), question('q1', 'pending')], {
    activeTurnId: 't1'
});
add('messages that opened a turn and one that came in while it ran', [
    turn('t1', 'done', { origin: 'agent', messageFrom: ['node-a'] }),
    note('m1', 't1', { message: { from: 'node-a', title: 'A', text: 'hi' } }),
    note('s1', 't1', { said: true }),
    tool('r1'),
    note('m2', 't1', { message: { from: 'node-b', title: 'B', text: 'hey' } }),
    tool('r2'),
    reply('a1')
]);
add(
    'a running turn a message opened',
    [turn('t1', 'running', { origin: 'agent' }), note('m1', 't1', { message: { from: 'node-a', title: 'A', text: 'hi' } }), tool('r1')],
    { activeTurnId: 't1' }
);
add('a running turn that did nothing yet', [turn('t1', 'running'), user('u1')], { activeTurnId: 't1' });
add('a failed turn that said why', [turn('t1', 'error'), user('u1'), tool('r1'), note('n1', 't1', { level: 'error', text: 'It broke.' })]);
add('a failed turn with nothing behind its header', [turn('t1', 'error'), user('u1'), note('n1', 't1', { level: 'error', text: 'It broke.' })]);
add('a stopped turn with only an answer', [turn('t1', 'aborted'), user('u1'), reply('a1')]);
add('an agent turn at a scheduled wake-up', [turn('t1', 'done', { origin: 'agent', wakeup: true }), reply('a1')]);
add('an agent turn woken by a finished command', [
    turn('t1', 'done', { origin: 'agent', label: 'Background command "bun test" completed (exit code 0)' }),
    reply('a1')
]);
add('an agent turn woken by one task it names', [turn('t1', 'done', { origin: 'agent', taskIds: ['x'], label: 'Build' }), reply('a1')]);

const random = seeded(4242);
const pick = pickBy(random);

let serial = 0;

function randomItem(turnId: string, depth: number): Fields[] {
    serial += 1;
    const id = `x${serial}`;

    switch (
        pick(['read', 'read', 'bash', 'edit', 'reply', 'reply', 'think', 'note', 'agent', 'image', 'workflow', 'compaction', 'user', 'write', 'grep', 'web'])
    ) {
        case 'read':
            return [tool(id, 'Read', { file_path: `${id}.ts` }, 'done', turnId)];
        case 'bash':
            return [tool(id, 'Bash', { command: `echo ${id}` }, pick(['done', 'done', 'error']), turnId)];
        case 'edit':
            return [edit(id, pick(['a.ts', 'b.ts', `${id}.ts`]), turnId, pick(['done', 'done', 'error']))];
        case 'write':
            return [tool(id, 'Write', { file_path: pick(['a.ts', `${id}.ts`]), content: 'x' }, pick(['done', 'error']), turnId)];
        case 'grep':
            return [tool(id, pick(['Grep', 'Glob', 'Grep']), { pattern: 'x' }, 'done', turnId)];
        case 'web':
            return [tool(id, pick(['WebFetch', 'WebSearch', 'Skill', 'TodoWrite', 'Task', 'mcp__srv__call']), { url: 'u', query: 'q' }, 'done', turnId)];
        case 'reply':
            return [reply(id, turnId, pick(['Done.', 'Here you go.', '']))];
        case 'think':
            return [thinking(id, turnId)];
        case 'note':
            return [note(id, turnId, pick([{}, { level: 'warning' }]))];
        case 'agent':
            return [
                agent(id, turnId, { status: pick(['running', 'done', 'failed']), background: random() < 0.5, toolUseId: `use-${id}` }),
                ...(depth < 2 && random() < 0.5 ? [tool(`${id}-c`, 'Read', {}, 'done', turnId, { parentToolUseId: `use-${id}` })] : [])
            ];
        case 'image':
            return [tool(id, 'ImageGeneration', {}, pick(['done', 'running']), turnId)];
        case 'workflow':
            return [tool(id, 'Workflow', {}, pick(['done', 'running']), turnId, { workflow: { name: 'flow', phases: [], agents: [] } })];
        case 'compaction':
            return [compaction(id, turnId)];
        default:
            return [user(id, turnId)];
    }
}

for (let index = 0; index < 120; index += 1) {
    const items: Fields[] = [];
    const turns = Math.floor(random() * 3) + 1;
    let active: string | undefined;

    for (let position = 0; position < turns; position += 1) {
        const turnId = `rt${position}`;
        const running = position === turns - 1 && random() < 0.35;
        const state = running ? 'running' : pick(['done', 'done', 'done', 'aborted', 'error'] as const);

        if (running) {
            active = turnId;
        }

        items.push(
            turn(turnId, state, {
                ...(random() < 0.2 ? { origin: 'agent', label: pick(['Found', undefined]) } : {}),
                ...(random() < 0.2 ? { checkpoint: 'tree' } : {}),
                ...(random() < 0.15 ? { checkpointDiff: random() < 0.5 ? diff : { files: [], truncated: false } } : {})
            })
        );

        if (random() < 0.8) {
            items.push(user(`u-${turnId}`, turnId));
        }

        for (let count = Math.floor(random() * 7); count > 0; count -= 1) {
            items.push(...randomItem(turnId, 0));
        }

        if (!running && random() < 0.7) {
            items.push(reply(`end-${turnId}`, turnId));
        }
    }

    const calls = items.filter((item) => item.kind === 'tool' && (item.parentToolUseId ?? null) === null).map((item) => String(item.id));

    add(`seeded thread ${index}`, items, {
        ...(active === undefined ? {} : { activeTurnId: active }),
        expandedGroups: calls.flatMap((id) => (random() < 0.2 ? [`group-${id}`] : random() < 0.1 ? [`group-${id}:open`] : [])),
        openCalls: calls.filter(() => random() < 0.12),
        hideTools: random() < 0.1,
        expandedTurns: random() < 0.3 ? ['rt0'] : [],
        forkedTurns: random() < 0.3 ? ['rt0'] : []
    });
}

const LIMIT_TEXT = "You've hit your 5-hour limit";
const USAGE = { kind: 'usage' };
const OVERLOAD = { kind: 'overload' };

/* An error note, by default one about a refused request as an older host wrote it. */
function failed(id: string, turnId: string | null, extra: Fields = {}): Fields {
    return note(id, turnId, { level: 'error', text: 'The request failed: rate limit', ...extra });
}

function refusedAgent(id: string, turnId: string | null = null): Fields {
    return failed(`note-${id}`, turnId, { limit: USAGE, parentToolUseId: id });
}

/* A turn the limit stopped at once: the answer, the request and the error of the turn all say so. */
function refusedTurn(id: string, extra: Fields = {}, marked = true): Fields[] {
    const limit = marked ? { limit: USAGE } : {};

    return [
        turn(id, 'error', { limit: USAGE, ...extra }),
        reply(`${id}-reply`, id, LIMIT_TEXT),
        failed(`${id}-request`, id, limit),
        failed(`${id}-error`, id, { text: LIMIT_TEXT, ...limit })
    ];
}

function failedAgent(id: string, description: string, extra: Fields = {}): Fields {
    return agent(`row-${id}`, 't1', { toolUseId: id, description, background: true, status: 'failed', ...extra });
}

function reviews(first: Fields = {}, second: Fields = {}): Fields[] {
    return [
        turn('t1'),
        user('u1', 't1', 'review it'),
        failedAgent('a1', 'Review the parser', first),
        failedAgent('a2', 'Check CI', second),
        reply('r1', 't1', 'The reviews are running.')
    ];
}

const failedWake: Fields = { origin: 'agent', label: 'Review the parser', taskToolUseId: 'a1', taskFailed: true };
const later = Number.MAX_SAFE_INTEGER;

function reviewsRun(): Fields[] {
    return [...reviews(), refusedAgent('a1'), ...refusedTurn('t2', failedWake), refusedAgent('a2')];
}

add('a run of refused requests is one line over the turns it goes on in', reviewsRun());
add('and opens by its id', reviewsRun(), { expandedGroups: ['limit-note-a1'] });
add('and ends where the chat goes on', [...reviewsRun(), turn('t3', 'done', { origin: 'agent', label: 'the usage limit reset' }), reply('r3', 't3', 'Ready.')]);
add('refused requests without a mark are gathered by the turn that names the limit', [
    ...reviews(),
    failed('n1', null),
    ...refusedTurn('t2', {}, false),
    failed('n2', null)
]);
add('refused requests stay notes while nothing names the limit', [...reviews(), failed('n1', null)]);

function stoppedByPlan(): Fields {
    return turn('t1', 'error', { limit: USAGE });
}

add('an error that asks to sign in keeps its line', [
    stoppedByPlan(),
    failed('n1', 't1', { text: 'Session expired', limit: USAGE, signIn: { account: 'work' } })
]);
add(
    'an error that is no limit keeps its line beside a refused sub-agent',
    [
        stoppedByPlan(),
        refusedAgent('a1', 't1'),
        failed('n1', 't1', { text: 'The request failed: invalid request' }),
        failed('n2', 't1', { text: 'Prompt is too long', limit: USAGE })
    ],
    { expandedTurns: ['t1'] }
);
add(
    'an error without the mark of a limit keeps its line beside a marked request',
    [
        turn('t1', 'error', { limit: OVERLOAD }),
        failed('n1', 't1', { text: 'The request failed: overloaded', limit: OVERLOAD }),
        failed('n2', 't1', { text: 'Prompt is too long' })
    ],
    { expandedTurns: ['t1'] }
);

for (const marked of [true, false]) {
    const [head, ...rest] = refusedTurn('t1', {}, marked);
    const inTurn = [head!, ...['a1', 'a2'].map((id) => failed(id, 't1', marked ? { limit: USAGE, parentToolUseId: id } : {})), ...rest];

    add(`refusals of two sub-agents and the chat in one turn are three, marked ${marked}`, inTurn);

    if (!marked) {
        const unanswered = inTurn.filter((item) => item.kind !== 'assistant');

        add('refusals without a mark and without the answer of the chat keep every line', unanswered);
        add('and all of them show once the turn is opened', unanswered, { expandedTurns: ['t1'] });
    }
}

function twice(between: Fields[], state: 'running' | 'error'): Fields[] {
    return [
        turn('t1', state, state === 'error' ? { limit: USAGE } : {}),
        failed('n1', 't1', { limit: USAGE }),
        ...between,
        failed('n2', 't1', { limit: USAGE }),
        ...(state === 'error' ? [failed('n3', 't1', { text: LIMIT_TEXT, limit: USAGE })] : [])
    ];
}

function again(): Fields[] {
    return [reply('r2', 't1', LIMIT_TEXT)];
}

add('two refusals of a running turn', twice([], 'running'), { activeTurnId: 't1' });
add('stay two on the same open line when the turn ends', twice([], 'error'), { expandedGroups: ['limit-n1'] });
add('two refusals around an answer are two lines while the turn runs', twice(again(), 'running'), { activeTurnId: 't1' });
add('that become one line keep it open', twice(again(), 'error'), { expandedGroups: ['limit-n2'] });
add('and close at once when both were open', twice(again(), 'error'), { expandedGroups: ['limit-n1', 'limit-n2'] });

for (const [state, extra] of Object.entries({
    failed: {},
    running: { status: 'running' },
    done: { status: 'done' },
    stopped: { stopped: true },
    'started again': { startedAt: later }
})) {
    add(`a refused sub-agent that is ${state} beside one that failed`, [...reviews({}, extra), refusedAgent('a1'), refusedAgent('a2')]);
}

add('a turn woken by another failure of its sub-agent keeps its header', [
    ...reviews(),
    failed('n1', null, { text: 'The request failed: invalid request', parentToolUseId: 'a1' }),
    ...refusedTurn('t2', failedWake)
]);
add('a turn woken by a sub-agent no line names keeps its header', [...reviews(), ...refusedTurn('t2', failedWake)]);
add('a turn woken by another sub-agent than the line names keeps its header', [...reviews(), refusedAgent('a2'), ...refusedTurn('t2', failedWake)]);
add('a turn woken by a sub-agent the thread does not hold keeps its header', [refusedAgent('a1'), ...refusedTurn('t2', failedWake)]);
add('a turn woken by a task keeps its header', [...reviews(), refusedAgent('a1'), ...refusedTurn('t2', { origin: 'agent', taskIds: ['one'] })]);

for (const extra of [
    { status: 'running', startedAt: later },
    { status: 'done', startedAt: later },
    { status: 'failed', startedAt: later },
    { status: 'failed', stopped: true }
]) {
    add(`the header comes back once its sub-agent is ${JSON.stringify(extra)}`, [...reviews(extra), refusedAgent('a1'), ...refusedTurn('t2', failedWake)]);
}

const RESUMED = 'Resumed after the usage limit reset';

for (const wake of [{ messageFrom: ['node'] }, { taskIds: ['one'] }, {}, { origin: undefined }] as Fields[]) {
    add(`a turn after a reset, woken by ${Object.keys(wake).join() || 'its label'}`, [
        ...refusedTurn('t1', { origin: 'agent', ...wake }),
        turn('t2', 'error', { origin: 'agent', limit: OVERLOAD, label: 'the usage limit reset', ...wake }),
        note('t2-again', 't2', { text: RESUMED }),
        failed('t2-error', 't2', { text: 'Overloaded', limit: OVERLOAD })
    ]);
}

add('a turn woken by a task it names keeps its header under no line', [
    ...reviews(),
    ...refusedTurn('t2', { origin: 'agent', taskIds: ['one'], label: 'Review the parser' })
]);
add('a turn the limit stopped after work keeps its header', [
    turn('t3', 'error', { limit: USAGE }),
    reply('early', 't3', 'First.'),
    reply('later', 't3', 'I start with the parser.'),
    ...refusedTurn('t3').slice(1)
]);
add('a turn a limit stopped keeps the message of the person', [refusedTurn('t1')[0]!, user('u1', 't1', 'go on'), ...refusedTurn('t1').slice(1)]);

function attempt(id: string, retried: boolean): Fields[] {
    return [
        turn(id, 'error', { limit: OVERLOAD, ...(retried ? { origin: 'agent', label: 'the model was overloaded' } : {}) }),
        ...(retried ? [note(`${id}-again`, id, { text: 'Tried again after the model was overloaded' })] : []),
        failed(`${id}-error`, id, { text: 'Overloaded', limit: OVERLOAD })
    ];
}

add('tries over an overloaded model are one line', [...attempt('t1', false), ...attempt('t2', true), ...attempt('t3', true)]);
add('where the chat went on stays in the thread', [...refusedTurn('t1'), note('continued-t1', 't1', { text: 'Continued on another account' })]);
add('a failed turn without a limit keeps its error', [turn('t1', 'error'), failed('n1', 't1', { text: 'The request failed: invalid request' })]);
add('a refused request of a turn that went on is told apart', [turn('t1'), failed('n1', 't1', { limit: OVERLOAD }), reply('r1', 't1', 'Done.')], {
    expandedTurns: ['t1']
});
add(
    'the line stands under the files and forks of its turn',
    [
        turn('t1', 'error', { limit: USAGE, checkpointDiff: diff }),
        edit('e1'),
        reply('r1', 't1', 'I start with the parser.'),
        ...refusedTurn('t1').slice(1),
        refusedAgent('a1')
    ],
    { forkedTurns: ['t1'] }
);

const randomLimit = seeded(283);
const pickLimit = pickBy(randomLimit);

/* Threads where refusals, errors of another kind and work stand in any order, also as no host would write them. */
for (let index = 0; index < 60; index += 1) {
    const items: Fields[] = [];
    const statuses = { a1: pickLimit(['failed', 'failed', 'done', 'running']), a2: pickLimit(['failed', 'done']) };
    let part = 0;

    const refusal = (turnId: string | null): Fields => {
        part += 1;
        const limit = pickLimit([undefined, undefined, USAGE, USAGE, OVERLOAD]);

        return failed(`p${part}`, turnId, {
            text: pickLimit(['The request failed: rate limit', 'The request failed: overloaded', 'The request failed: invalid request', LIMIT_TEXT]),
            ...(limit === undefined ? {} : { limit }),
            ...(randomLimit() < 0.4 ? { parentToolUseId: pickLimit(['a1', 'a2', 'gone']) } : {})
        });
    };

    for (let position = 0; position < 4; position += 1) {
        const turnId = `t${position + 1}`;
        const state = pickLimit(['done', 'error', 'error', 'error'] as const);
        const limit = pickLimit([undefined, USAGE, USAGE, OVERLOAD]);

        items.push(
            turn(turnId, state, {
                ...(limit === undefined ? {} : { limit }),
                ...pickLimit<Fields>([
                    {},
                    failedWake,
                    { origin: 'agent', label: 'the model was overloaded' },
                    { origin: 'agent', taskIds: ['one'], label: 'Build' }
                ])
            })
        );

        if (position === 0) {
            items.push(...Object.entries(statuses).map(([id, status]) => failedAgent(id, id, { status })));
        }

        for (let count = Math.floor(randomLimit() * 6); count > 0; count -= 1) {
            part += 1;
            items.push(
                pickLimit([
                    () => refusal(turnId),
                    () => refusal(turnId),
                    () => reply(`p${part}`, turnId, pickLimit([LIMIT_TEXT, LIMIT_TEXT, 'Done.'])),
                    () => note(`p${part}`, turnId, { text: pickLimit([RESUMED, 'Tried again after the model was overloaded', 'Noted.']) }),
                    () => tool(`p${part}`, 'Read', { file_path: 'a.ts' }, 'done', turnId),
                    () => user(`p${part}`, turnId)
                ])()
            );
        }

        for (let count = Math.floor(randomLimit() * 3); count > 0; count -= 1) {
            items.push(refusal(null));
        }
    }

    add(`seeded limits ${index}`, items, {
        expandedTurns: ['t1', 't2', 't3', 't4'].filter(() => randomLimit() < 0.3),
        expandedGroups: items.filter((item) => item.kind === 'note' && randomLimit() < 0.2).map((item) => `limit-${String(item.id)}`)
    });
}

/* What a turn did, the zeros left out; `failedTasks` names the ones a host may call canceled. */
function countsOf(counts: Record<string, unknown>): string {
    return Object.entries(counts)
        .filter(([, count]) => count !== 0)
        .map(([key, count]) => `${key}=${Array.isArray(count) ? count.join('+') : String(count)}`)
        .join(' ');
}

interface Branch {
    item: { id: string };
    children: { id: string }[];
    nested: Branch[];
}

function branchOf(branch: Branch): string {
    return `${branch.item.id}[${branch.children.map((child) => child.id).join(',')}][${branch.nested.map(branchOf).join(',')}]`;
}

function idsOf(items: unknown): string {
    return (items as { id: string }[]).map((entry) => entry.id).join(',');
}

interface LimitFailure {
    id: string;
    text: string;
    itemIds: string[];
    toolUseId?: string;
    turn?: { id: string };
    agent?: { name: string };
}

function describeLimit(row: { limit: string; failures: LimitFailure[]; expanded: boolean; toggleIds: string[]; recovered?: true }): string[] {
    const failures = row.failures.map((failure) =>
        [failure.itemIds.join('+'), failure.toolUseId, failure.turn?.id, failure.agent?.name, `"${failure.text}"`].map((word) => word ?? '-').join('/')
    );

    return [
        row.limit,
        row.expanded ? 'expanded' : 'folded',
        `toggle=${row.toggleIds.join('+')}`,
        `agents=${agentsRefused(row.failures) ?? '-'}`,
        ...(row.recovered === true ? ['recovered'] : []),
        ...failures
    ];
}

/* A row as one line of words, which the Swift test writes of its own rows and compares. */
function describeRow(row: TimelineRow): string {
    const words: string[] = [row.kind, row.id];
    const thought = row.thought as { id: string } | undefined;

    switch (row.kind) {
        case 'work':
        case 'work-live':
            words.push(...(row.nested ? ['nested'] : []), ...(row.open ? ['open'] : []), ...(row.holds ? [`holds=${String(row.holds)}`] : []));
            break;
        case 'work-group':
            words.push(idsOf(row.tools), row.expanded ? 'expanded' : 'folded', `toggle=${String(row.toggleId)}`, `"${String(row.summary)}"`);
            break;
        case 'turn-fold':
            words.push(`"${String(row.label)}"`, row.expandable ? (row.expanded ? 'expanded' : 'folded') : 'label', countsOf(row.counts as never));
            break;
        case 'working':
            words.push(countsOf(row.counts as never));
            break;
        case 'turn-start':
            words.push(`"${String(row.label)}"`);
            break;
        case 'subagent':
            words.push(branchOf(row as never));
            break;
        case 'changed-files':
            words.push(idsOf(row.tools));
            break;
        case 'todos':
            words.push(
                (row.todos as { text: string; state: string }[]).map((todo) => `${todo.state} ${todo.text}`).join(','),
                row.expanded ? 'expanded' : 'folded'
            );
            break;
    }

    if (row.kind === 'limit') {
        words.push(...describeLimit(row as never));
    }

    const start = row.start as { label: string } | undefined;

    words.push(
        ...(start === undefined ? [] : [`start="${start.label}"`]),
        ...(thought === undefined ? [] : [`thought=${thought.id}`]),
        ...(row.opens === true ? ['opens'] : [])
    );

    return words.filter((word) => word !== '').join(' ');
}

const timeline = timelineCases.map((entry) => {
    const items = entry.items.map((item) => ChatItemSchema.parse(item));
    const rows = timelineLogic.deriveTimelineRows(items, {
        expandedGroups: new Set(entry.expandedGroups ?? []),
        openCalls: new Set(entry.openCalls ?? []),
        expandedTurns: new Set(entry.expandedTurns ?? []),
        expandedSubagents: new Set(),
        activeTurnId: entry.activeTurnId ?? null,
        forkedTurns: new Set(entry.forkedTurns ?? []),
        hideTools: entry.hideTools === true
    });
    const gathered = limitRowsOf(rows);

    return {
        name: entry.name,
        items,
        activeTurnId: entry.activeTurnId ?? null,
        expandedTurns: entry.expandedTurns ?? [],
        expandedGroups: entry.expandedGroups ?? [],
        openCalls: entry.openCalls ?? [],
        hideTools: entry.hideTools === true,
        forkedTurns: entry.forkedTurns ?? [],
        rows: rows.map(describeRow),
        ...(gathered.size === 0 ? {} : { limitRows: Object.fromEntries(gathered) })
    };
});

const { shortTodos } = await adecore<{
    shortTodos(todos: { text: string; state: string }[]): { done: number; shown: { text: string }[]; more: number } | null;
}>(`${chatLogic}/todos.js`);

const shortCases = [
    [8, 2],
    [9, 0],
    [9, 1],
    [9, 4],
    [12, 5],
    [12, 8],
    [12, 10],
    [12, 12]
].flatMap(([length, done]) =>
    ['open', 'active'].map((next) => Array.from({ length: length! }, (_, index) => (index < done! ? 'done' : index === done ? next : 'open')))
);
const shortened = shortCases.map((states) => {
    const short = shortTodos(states.map((state, index) => ({ text: String(index), state })));

    return { states, short: short && { ...short, shown: short.shown.map((todo) => todo.text) } };
});

const catalogModule = await adecore<{
    TOOL_CATALOG: Record<string, { summary: string[] }>;
}>(`${chatLogic}/tool-catalog.js`);
const toolsModule = await adecore<{
    toolSummary(name: string, input: unknown): string;
    toolLine(name: string, input: unknown): string;
    changedLines(tool: ChatItem): { added: number; removed: number } | null;
    toolSummaryIsPath(name: string, input: unknown): boolean;
    isFileChange(name: string): boolean;
}>(`${chatLogic}/tools.js`);
const iconModule = await adecore<{ toolIcon(name: string): { props: { icon: { displayName?: string } } } }>(`${root}/dist/chat/ui/icons.js`);

function kebab(name: string): string {
    return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

const catalogNames = Object.keys(catalogModule.TOOL_CATALOG);
const otherNames = ['ImageGeneration', 'Change', 'mcp__server__tool', 'mcp__ruimte__view_list', 'Unknown', ''];

const toolTable = [...catalogNames, ...otherNames].map((name) => {
    const icon = iconModule.toolIcon(name).props.icon.displayName ?? '';

    return {
        name,
        icon: kebab(icon),
        // No Swift test reads the keys. They are here so that `check:swift` fails when they change, since ChatPresentation.swift keeps a copy.
        summary: catalogModule.TOOL_CATALOG[name]?.summary ?? null,
        changesFiles: toolsModule.isFileChange(name)
    };
});

const summaryInputs: [string, unknown][] = [
    ['Read', { file_path: 'a/b.ts' }],
    ['Read', {}],
    ['Read', { file_path: 3 }],
    ['Read', { notebook_path: 'n.ipynb' }],
    ['NotebookRead', { notebook_path: 'n.ipynb' }],
    ['NotebookRead', { file_path: 'f', notebook_path: 'n.ipynb' }],
    ['NotebookEdit', { notebook_path: 'n.ipynb' }],
    ['NotebookEdit', { file_path: 'f.ipynb', notebook_path: 'n.ipynb' }],
    ['Edit', { file_path: 'e.ts', old_string: 'x' }],
    ['Write', { file_path: 'w.ts', content: 'c' }],
    ['MultiEdit', { file_path: 'm.ts', edits: [] }],
    ['ApplyPatch', { summary: 'Touched 2 files' }],
    ['ApplyPatch', { file_path: 'p.ts' }],
    ['Bash', { description: 'List', command: 'ls' }],
    ['Bash', { command: 'ls' }],
    ['Bash', { description: 3, command: 'ls' }],
    ['Bash', { command: ['ls'] }],
    ['Grep', { pattern: 'x', path: 'y' }],
    ['Glob', { pattern: '*.ts' }],
    ['WebFetch', { url: 'https://a', query: 'q' }],
    ['WebFetch', { query: 'q' }],
    ['WebSearch', { query: 'q' }],
    ['Task', { description: 'Look', prompt: 'p' }],
    ['Agent', { description: 'Look' }],
    ['Skill', { skill: 'review' }],
    ['TodoWrite', { todos: [] }],
    ['TodoWrite', { summary: 'x' }],
    ['Workflow', { script: 'x' }],
    ['mcp__server__tool', { first: 3, second: 'second', third: 'third' }],
    ['mcp__server__tool', { first: 3 }],
    ['Unknown', { a: 'a', b: 'b' }],
    ['Unknown', {}],
    ['Unknown', null],
    ['Unknown', 'text'],
    ['Read', null],
    ['Read', 'text'],
    ['Bash', []],
    ['Bash', { description: 'Serve', command: 'bun dev', run_in_background: true }],
    ['PowerShell', { description: 'Serve', command: 'bun dev' }],
    ['Bash', { description: 'Nothing', command: '  ' }]
];

const toolSummaries = summaryInputs.map(([name, input]) => ({
    name,
    input,
    summary: toolsModule.toolSummary(name, input),
    line: toolsModule.toolLine(name, input),
    isPath: toolsModule.toolSummaryIsPath(name, input)
}));

const { splitThought } = await adecore<{ splitThought(text: string): { title: string; body: string } }>(`${chatLogic}/thought.js`);

const thoughts = [
    '**Checking the failing test**\n\nThe test fails because the entry is written first.',
    '\n\n  **Reading the outbox**  \nIt holds two entries.',
    'The entry is written first.\n\n**Then** the task settles.',
    'The entry is written first. So it races, and **that** is it.',
    '**Note** that the outbox runs first.',
    '**The outbox runs first. Then** the task settles.',
    'Version 1.5 of `a.ts` breaks it? Then revert.',
    'It says "stop." Then it stops.',
    'No sentence end here\nbut a second line',
    'A lead without an end\n \nand a second paragraph.',
    '- read it\n- fix it. Test it.',
    'Looking at the outbox',
    '**Only a heading**',
    '',
    '  \n '
].map((text) => ({ text, ...splitThought(text) }));

function lineOf(count: number): string {
    return Array.from({ length: count }, (_, index) => `line ${index}`).join('\n');
}

const changedLineCalls: { name: string; input: unknown; changes?: Fields[] }[] = [
    { name: 'Edit', input: { file_path: 'a.ts', old_string: 'a\nb\nc', new_string: 'a\nx\nc\nd' } },
    { name: 'Edit', input: { file_path: 'a.ts', old_string: 'a\n', new_string: 'a\nb\n' } },
    { name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: '' } },
    { name: 'Edit', input: { file_path: 'a.ts', old_string: lineOf(401), new_string: 'x' } },
    { name: 'Edit', input: {} },
    { name: 'Write', input: { file_path: 'a.ts', content: lineOf(900) } },
    {
        name: 'MultiEdit',
        input: {
            file_path: 'a.ts',
            edits: [
                { old_string: 'a', new_string: 'b' },
                { old_string: 'c\nd', new_string: 'd\nc' }
            ]
        }
    },
    { name: 'Read', input: { file_path: 'a.ts' } },
    {
        name: 'ApplyPatch',
        input: {},
        changes: [
            { path: 'a.ts', kind: 'update', diff: '--- a\n+++ b\n@@ -1,3 +1,3 @@\n a\n--- gone\n+++ new\n c\n\\ No newline at end of file' },
            { path: 'b.ts', kind: 'add', diff: '--- a\n+++ b\n+one\n+two\n-three' }
        ]
    }
];

const changedLines = changedLineCalls.map((call) => ({
    ...call,
    lines: toolsModule.changedLines(
        ChatItemSchema.parse(tool('c1', call.name, call.input, 'done', 't1', call.changes === undefined ? {} : { changes: call.changes }))
    )
}));

const groupNames = [...catalogNames, 'ImageGeneration', 'Change', 'mcp__server__tool', 'Unknown'];
const groupRuns: ChatItem[][] = [];
let groupId = 0;

function groupTool(name: string, state = 'done', input: unknown = { file_path: `f${groupId}.ts` }, extra: Fields = {}): ChatItem {
    groupId += 1;

    return ChatItemSchema.parse(tool(`g${groupId}`, name, input, state, 't1', extra));
}

for (const name of groupNames) {
    for (const count of [1, 2, 3]) {
        groupRuns.push(Array.from({ length: count }, () => groupTool(name)));
    }

    groupRuns.push([groupTool(name, 'error'), groupTool(name)]);
}

for (const first of groupNames) {
    for (const second of groupNames) {
        groupRuns.push([groupTool(first), groupTool(second)]);
    }
}

groupRuns.push(
    [groupTool('Edit', 'done', { file_path: 'a.ts' }), groupTool('Edit', 'done', { file_path: 'a.ts' }), groupTool('Edit', 'done', { file_path: 'b.ts' })],
    [groupTool('Edit', 'error', { file_path: 'a.ts' }), groupTool('Edit', 'error', { file_path: 'b.ts' })],
    [groupTool('Edit', 'error', { file_path: 'a.ts' }), groupTool('Write', 'done', { file_path: 'b.ts' })],
    [groupTool('Write', 'done', { file_path: 'a.ts' }), groupTool('Edit', 'done', { file_path: 'a.ts' }), groupTool('Edit', 'done', {})],
    [groupTool('Write', 'error', { file_path: 'a.ts' }), groupTool('Write', 'done', { file_path: 'a.ts' })],
    [groupTool('ApplyPatch', 'done', {}), groupTool('Edit', 'done', { file_path: 'a.ts' })],
    [
        groupTool('Read'),
        groupTool('Edit', 'done', { file_path: 'a.ts' }),
        groupTool('Bash', 'done', { command: 'ls' }),
        groupTool('Read'),
        groupTool('Mystery')
    ],
    [groupTool('Read'), groupTool('Read'), groupTool('Grep', 'done', { pattern: 'x' }), groupTool('Zed'), groupTool('Zed')],
    [groupTool('NotebookEdit', 'done', { notebook_path: 'n' }), groupTool('NotebookEdit', 'done', { notebook_path: 'm' })],
    [groupTool('Task', 'done', { description: 'a' }), groupTool('Agent', 'done', { description: 'b' })],
    [groupTool('Read', 'done', { file_path: 'a.PNG' }), groupTool('Read'), groupTool('NotebookRead', 'done', { file_path: 'b.svg' })],
    [groupTool('Bash', 'done', { command: 'bun dev', run_in_background: true }), groupTool('Bash', 'done', { command: 'ls' })],
    [
        groupTool(
            'ApplyPatch',
            'done',
            {},
            {
                changes: [
                    { path: 'a.ts', kind: 'update', diff: '' },
                    { path: 'b.ts', kind: 'update', diff: '' }
                ]
            }
        ),
        groupTool('Edit', 'done', { file_path: 'b.ts' })
    ]
);

const groupSeed = seeded(99);
const pickGroup = pickBy(groupSeed);

for (let index = 0; index < 120; index += 1) {
    const length = Math.floor(groupSeed() * 8) + 1;
    groupRuns.push(
        Array.from({ length }, () =>
            groupTool(pickGroup(groupNames), groupSeed() < 0.2 ? 'error' : 'done', groupSeed() < 0.5 ? { file_path: `f${Math.floor(groupSeed() * 3)}.ts` } : {})
        )
    );
}

const sentences = groupRuns.map((run) => ({
    tools: run.map((entry) => {
        const { id, name, state, input, changes } = entry as ChatItem & { name: string; state: string; input: unknown; changes?: unknown };
        return { id, name, state, input, ...(changes === undefined ? {} : { changes }) };
    }),
    group: timelineLogic.summarizeGroup(run),
    counts: countsOf(timelineLogic.turnCounts(run))
}));

const editInputs: [string, unknown][] = [
    ['Edit', { file_path: 'a.ts', old_string: 'one\ntwo', new_string: 'three' }],
    ['Edit', { file_path: 'a.ts', old_string: '', new_string: 'added\nlines\n' }],
    ['Edit', { file_path: 'a.ts', old_string: 'gone', new_string: '' }],
    ['Edit', { file_path: 'a.ts' }],
    ['Edit', { file_path: 'a.ts', old_string: 3, new_string: null }],
    ['Edit', { file_path: '', old_string: 'a', new_string: 'b' }],
    ['Edit', { old_string: 'a', new_string: 'b' }],
    ['Edit', { file_path: 4, old_string: 'a', new_string: 'b' }],
    ['Edit', null],
    ['Edit', 'text'],
    ['Edit', []],
    ['Write', { file_path: 'w.ts', content: 'line one\nline two\n' }],
    ['Write', { file_path: 'w.ts', content: '' }],
    ['Write', { file_path: 'w.ts' }],
    ['Write', { file_path: 'w.ts', content: 7 }],
    ['Write', { content: 'x' }],
    [
        'MultiEdit',
        {
            file_path: 'm.ts',
            edits: [
                { old_string: 'a', new_string: 'b' },
                { old_string: 'c\nd', new_string: 'e' }
            ]
        }
    ],
    ['MultiEdit', { file_path: 'm.ts', edits: [] }],
    ['MultiEdit', { file_path: 'm.ts', edits: [{ old_string: 'a', new_string: 'b' }, 'text', null, 4, { new_string: 'only' }] }],
    ['MultiEdit', { file_path: 'm.ts' }],
    ['MultiEdit', { file_path: 'm.ts', edits: 'no' }],
    ['MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }] }],
    ['NotebookEdit', { file_path: 'n.ipynb', new_source: 'x' }],
    ['ApplyPatch', { file_path: 'p.ts' }],
    ['Bash', { file_path: 'b.sh', command: 'ls' }],
    ['Read', { file_path: 'r.ts' }],
    ['Unknown', { file_path: 'u.ts', old_string: 'a', new_string: 'b' }]
];

const fileEdits = editInputs.map(([name, input]) => ({ name, input, edit: toolFileEdit(name, input) }));

const { shellCommands } = await adecore<{
    shellCommands(source: string): { words: { text: string }[]; program: { index: number; name: string } | null; heredocs: unknown[]; redirects: unknown[] }[];
}>(`${chatLogic}/embedded-code.js`);

const shellLines = [
    '',
    '   ',
    'ls',
    'ls -la /tmp',
    'FOO=1 /opt/bin/tool run "a b" --x 2>&1 | grep -E \'x\' && sleep 3',
    'A=1 B=2',
    'A=1 B=2 make test',
    'sudo -u root apt install x',
    'env FOO=bar node script.js',
    'exec -a name sh',
    'nohup ./run.sh &',
    'time -p make',
    'command -v node',
    'nice -n 5 sleep 1',
    'uv run pytest -x',
    'poetry run python -m app',
    'pipenv run flask run',
    'uv sync',
    'uv run',
    'poetry',
    'cd /tmp && ls; pwd || echo no',
    'echo one; echo two\necho three',
    'a | b | c',
    '(cd sub && make) && echo ok',
    'echo "quoted ; not a split" && echo \'single | pipe\'',
    'echo "esc \\" quote" next',
    "echo 'it'\"'\"'s'",
    'echo a\\ b c',
    'echo $(date) `uname`',
    'echo ${HOME}/x',
    'cat file # comment ; ls',
    '# only a comment',
    'echo a \\\n  b',
    'cat > out.txt <<EOF\nhello\nEOF\nls',
    "cat <<'EOF' > out.sh\n$VAR stays\nEOF",
    'cat <<-EOF\n\tindented\n\tEOF\necho after',
    'python3 - <<PY\nprint(1)\nPY',
    'cat <<A <<B\nfirst\nA\nsecond\nB',
    'tool <<EOF\nunterminated',
    'cat <<< "here string" | wc',
    'grep x < in.txt > out.txt 2> err.txt',
    'cmd 2>&1 >/dev/null',
    'cmd &> all.log',
    'cmd >| forced.txt',
    'echo a >> log && echo b',
    'ls;;ls',
    'ls &&',
    '&& ls',
    '| ls',
    'a & b &',
    "echo 'unterminated",
    'echo "unterminated',
    'echo a\tb\rc',
    'git commit -m "feat: x" -m "body\nmore"',
    "bash -lc 'cd x && ls'",
    "node -e 'console.log(1)'",
    '/usr/local/bin/node -v',
    './local/bin/run',
    'FOO=1 BAR=2',
    'sudo',
    'sudo -',
    'env',
    'echo 日本語 \u{1f600} café',
    'echo "日本" | wc',
    'x=$(echo "a b") y',
    'echo {a,b} * ?',
    'if true; then echo yes; fi',
    'for i in 1 2; do echo $i; done',
    'while read l; do echo "$l"; done < file',
    'case x in a) echo a;; esac'
];

const shells = shellLines.map((source) => ({
    source,
    commands: shellCommands(source).map((command) => ({
        words: command.words.map((word) => word.text),
        program: command.program,
        heredocs: command.heredocs.length
    }))
}));

const { statusWordOf, subagentTitle } = await adecore<{
    statusWordOf(item: unknown, task: unknown): string;
    subagentTitle(item: unknown): string;
}>(`${root}/dist/chat/subagent-list.js`);

const taskRows = [
    { id: 'task-abc', origin: 'ruimte' },
    { id: 'task-abc', origin: 'native' },
    { id: 'task-abc' },
    { id: 'task-', origin: 'ruimte' },
    { id: 'abc', origin: 'ruimte' },
    { id: 'task-task-x', origin: 'ruimte' },
    { id: 'Task-abc', origin: 'ruimte' },
    { id: 'toolu_1' }
].map((row) => ({ row, taskId: taskIdOfRow(row) }));

const taskSettings: unknown[] = [
    null,
    { status: 'open' },
    { status: 'open', paused: { kind: 'usage', until: 5 } },
    { status: 'open', paused: { kind: 'usage' } },
    { status: 'cancelled' },
    { status: 'done' },
    { status: 'cancelled', paused: { kind: 'usage' } }
];

const subagentStatuses = (['running', 'done', 'failed'] as const).flatMap((status) =>
    taskSettings.map((task) => ({ item: ChatItemSchema.parse(agent('sa', 't1', { status })), task, word: statusWordOf({ status }, task) }))
);

const titles = [
    { description: 'Look', summary: 'S', subagentType: 'T' },
    { description: '', summary: 'S', subagentType: 'T' },
    { description: '', summary: null, subagentType: 'T' },
    { description: '', summary: '', subagentType: null },
    { description: '', summary: null, subagentType: null }
].map((fields) => ({ item: ChatItemSchema.parse(agent('sa', 't1', fields)), title: subagentTitle(fields) }));

const flyoutThreads: Fields[][] = [];
const flyoutRandom = seeded(31);
const pickFlyout = pickBy(flyoutRandom);

for (let index = 0; index < 80; index += 1) {
    const items: Fields[] = [];

    for (let position = 0; position < Math.floor(flyoutRandom() * 7) + 1; position += 1) {
        const turnId = `ft${Math.floor(flyoutRandom() * 3)}`;
        const id = `f${position}`;
        const roll = flyoutRandom();

        if (roll < 0.35) {
            items.push(user(id, turnId));
        } else if (roll < 0.9) {
            items.push(
                agent(id, turnId, {
                    status: pickFlyout(['running', 'done', 'failed']),
                    finishedAt: flyoutRandom() < 0.3 ? null : 1000 + Math.floor(flyoutRandom() * 400)
                })
            );
        } else {
            items.push(reply(id, turnId));
        }
    }

    flyoutThreads.push(items);
}

const flyouts = flyoutThreads.map((items) => {
    const parsed = items.map((item) => ChatItemSchema.parse(item));

    return { items: parsed, active: activeSubagents(parsed).map((entry) => entry.id) };
});

const { workflowPhases, workflowAgentTime, workflowAgentPreview, workflowCounts, workflowDescription } = await adecore<{
    workflowPhases(workflow: unknown, running: boolean): { key: string; title: string | null; agents: { agent: { index: number }; state: string }[] }[];
    workflowAgentTime(view: unknown): string | null;
    workflowAgentPreview(view: unknown): { tool: string | null; text: string | null };
    workflowCounts(phases: unknown): Record<string, number>;
    workflowDescription(input: unknown): string | null;
}>(`${chatLogic}/workflow.js`);

function workflowAgent(index: number, status: string, extra: Fields = {}): Fields {
    return {
        index,
        label: `agent ${index}`,
        phaseIndex: null,
        agentId: `id-${index}`,
        status,
        startedAt: 1000 + index,
        durationMs: 1500,
        lastTool: null,
        ...extra
    };
}

const workflowRandom = seeded(5);
const pickWorkflow = pickBy(workflowRandom);
const workflowCases: Fields[] = [
    { name: 'flow', phases: [], agents: [] },
    {
        name: null,
        phases: [
            { index: 0, title: 'Plan' },
            { index: 1, title: 'Build' }
        ],
        agents: []
    },
    {
        name: 'flow',
        phases: [
            { index: 0, title: 'Plan' },
            { index: 1, title: 'Build' }
        ],
        agents: [
            workflowAgent(0, 'done', { phaseIndex: 0, resultPreview: '# Result heading\n\nBody' }),
            workflowAgent(1, 'running', { phaseIndex: 1, lastTool: 'Bash', lastToolSummary: 'ls -la', promptPreview: 'Do it' }),
            workflowAgent(2, 'running', { phaseIndex: 1, startedAt: null, promptPreview: '## Ask\nmore' }),
            workflowAgent(3, 'failed', { phaseIndex: 0, error: '  \n## Broke  \nhard', resultPreview: 'kept', durationMs: null }),
            workflowAgent(4, 'running', { phaseIndex: null, lastTool: null, promptPreview: '   \n\n  first real line  ' }),
            workflowAgent(5, 'done', { phaseIndex: 9 })
        ]
    }
];

for (let index = 0; index < 40; index += 1) {
    const agents = Array.from({ length: Math.floor(workflowRandom() * 6) }, (_, position) =>
        workflowAgent(position, pickWorkflow(['running', 'done', 'failed']), {
            phaseIndex: workflowRandom() < 0.2 ? null : Math.floor(workflowRandom() * 3),
            startedAt: workflowRandom() < 0.3 ? null : 1000 + position,
            durationMs: workflowRandom() < 0.3 ? null : Math.floor(workflowRandom() * 4_000_000),
            lastTool: workflowRandom() < 0.5 ? 'Read' : null,
            ...(workflowRandom() < 0.5 ? { lastToolSummary: '# a\nb' } : {}),
            ...(workflowRandom() < 0.5 ? { promptPreview: '\n# asked' } : {}),
            ...(workflowRandom() < 0.5 ? { resultPreview: 'answered\nmore' } : {}),
            ...(workflowRandom() < 0.3 ? { error: 'oops' } : {})
        })
    );

    workflowCases.push({
        name: 'flow',
        phases: [0, 1, 2].filter(() => workflowRandom() < 0.7).map((phase) => ({ index: phase, title: `Phase ${phase}` })),
        agents
    });
}

const workflows = workflowCases.flatMap((workflow) =>
    [true, false].map((running) => {
        const phases = workflowPhases(workflow, running);

        return {
            workflow,
            running,
            phases: phases.map((phase) => ({
                key: phase.key,
                title: phase.title,
                agents: phase.agents.map((view) => ({
                    index: view.agent.index,
                    state: view.state,
                    time: workflowAgentTime(view),
                    preview: workflowAgentPreview(view)
                }))
            })),
            counts: workflowCounts(phases)
        };
    })
);

const workflowInputs: unknown[] = [
    { script: "export const meta = { description: 'Fix the build', name: 'x' }\nrun()" },
    { script: 'export const meta = { name: "x", description: "Say \\"hi\\" there" }' },
    { script: 'export const meta = { description: `Back\\ntick` }' },
    { script: "export const meta = {\n  // it's } a note\n  /* description: 'old' } */\n  description: 'after a comment'\n}" },
    { script: "export const meta = { description: 'http://a.b /* kept */' }" },
    { script: "export const meta = { description: '\\u{1F600} \\uD83D\\uDE00 \\x41 \\u0042 \\q' }" },
    { script: "export const meta = { description: 'one \\\ntwo \\\r\nthree' }" },
    { script: "export const meta = { nested: { description: 'inner' } }" },
    { script: "export const meta = { note: 'a } brace', description: 'after brace' }" },
    { script: "export const meta = { description: '   ' }" },
    { script: "export const meta = { description: '  padded  ' }" },
    { script: "const meta = { description: 'not exported' }" },
    { script: 'export const meta = { description: "unterminated' },
    { script: 'export  const   meta={description:"tight"}' },
    { script: "export const meta = { name: 'x' }" },
    { script: '' },
    { saved: 'name' },
    { script: 3 },
    null,
    'text'
];

const workflowDescriptions = workflowInputs.map((input) => ({ input, description: workflowDescription(input) }));

await writeGenerated(
    new Map([
        [
            destination,
            compactFixture({
                timeline,
                shortTodos: shortened,
                toolTable,
                toolSummaries,
                thoughts,
                changedLines,
                sentences,
                fileEdits,
                shells,
                taskRows,
                subagentStatuses,
                titles,
                flyouts,
                workflows,
                workflowDescriptions
            })
        ]
    ]),
    `${timeline.length} chat timeline cases and ${sentences.length} runs of calls`
);

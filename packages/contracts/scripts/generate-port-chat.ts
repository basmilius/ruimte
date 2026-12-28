import { resolve } from 'node:path';
import { ChatItemSchema, activeSubagents, taskIdOfRow, toolFileEdit } from '@adecore/agent-contracts';
import { packageDirectory, writeGenerated } from '../../../apps/ios/Scripts/generated.ts';
import { adecore, adecoreDependency, compactFixture, pickBy, seeded } from './adecore-port.ts';

/*
 * The cases the phone's chat is held to, with the answer the desktop's chat logic in `@adecore/agents-react` gives:
 * the marks of a tool, the files a call changes, and how a sub-agent and a workflow read.
 */
const destination = resolve(import.meta.dir, '../../../apps/ios/Tests/Fixtures/ports-chat.json');

/*
 * The rows a thread is drawn as and the sentences of a run of calls stay as the fixture has them: the phone kept its
 * own timeline when the desktop's changed, so these cases hold it to itself.
 */
const { timeline, sentences } = (await Bun.file(destination).json()) as { timeline: unknown[]; sentences: unknown[] };

const root = packageDirectory('@adecore/agents-react', resolve(import.meta.dir, '../../../apps/client/package.json'));
const chatLogic = `${root}/dist/chat/logic`;

const { default: i18next } = await adecoreDependency<{ default: { init(options: unknown): Promise<unknown> } }>('i18next', '@adecore/agents-react');
const { default: agentChat } = await adecore<{ default: Record<string, unknown> }>(`${root}/dist/locales/en/agent-chat.js`);

await i18next.init({ lng: 'en', fallbackLng: 'en', ns: ['agent-chat'], resources: { en: { 'agent-chat': agentChat } }, interpolation: { escapeValue: false } });

let clock = 36_340;

function base(id: string, turnId: string | null): { id: string; createdAt: number; turnId: string | null } {
    clock += 10;

    return { id, createdAt: clock, turnId };
}

type Fields = Record<string, unknown>;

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
    ['Bash', []]
];

const toolSummaries = summaryInputs.map(([name, input]) => ({
    name,
    input,
    summary: toolsModule.toolSummary(name, input),
    isPath: toolsModule.toolSummaryIsPath(name, input)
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

const { summaryWordOf, badgeCountOf, progressOf, statusWordOf, subagentTitle } = await adecore<{
    summaryWordOf(words: string[]): string;
    badgeCountOf(words: string[]): number;
    progressOf(states: string[]): { done: number; total: number; waiting: number; active: number };
    statusWordOf(item: unknown, task: unknown): string;
    subagentTitle(item: unknown): string;
}>(`${root}/dist/chat/subagent-list.js`);

const statusWords = ['running', 'paused', 'done', 'failed', 'cancelled'];
const rowStates = ['running', 'waiting', 'paused', 'done', 'failed', 'cancelled'];

function sequences(words: string[], longest: number): string[][] {
    const found: string[][] = [[]];

    for (let length = 1; length <= longest; length += 1) {
        let layer: string[][] = [[]];

        for (let position = 0; position < length; position += 1) {
            layer = layer.flatMap((prefix) => words.map((word) => [...prefix, word]));
        }

        found.push(...layer);
    }

    return found;
}

const subagentWords = sequences(statusWords, 3).map((words) => ({ words, summary: summaryWordOf(words), badge: badgeCountOf(words) }));
const subagentProgress = sequences(rowStates, 3).map((states) => ({ states, ...progressOf(states) }));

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
                sentences,
                fileEdits,
                shells,
                subagentWords,
                subagentProgress,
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

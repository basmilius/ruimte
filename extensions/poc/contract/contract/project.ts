/*
 * What `ProjectApi` does on both sides, held the same way against the four hosts it has: `createTestHost` and
 * `createTestServer` (`test/`), the client host (`apps/client/src/extensions/host/contract.dom.test.tsx`) and the
 * `ExtensionHost` of the machine (`apps/server/src/extensions/contract.integration.test.ts`). A call the API gains lands here:
 * the tables below do not compile without its arguments, nor without its answer when it is an action of the machine.
 */
import { describe, expect, test } from 'bun:test';
import type { ExtensionActionName } from '@ruimte/contracts/extension-actions';
import {
    EXTENSION_PROJECT_CALL_NAMES,
    EXTENSION_PROJECT_CALLS,
    EXTENSION_PROJECT_EVENTS,
    extensionCallAction,
    extensionCallAnswer,
    extensionCallOutput,
    type ExtensionActionCall,
    type ExtensionProjectCall,
    type ExtensionProjectEvent,
    type ExtensionProjectFunction
} from '@ruimte/contracts/extension-project-calls';
import type * as Project from '../../../../packages/extension/project';
import type { TestProjectAnswers } from '../../../../packages/extension/testing';

/* What each machine action answers a scenario, by its name and in the shape the API promises. */
export type ActionAnswers = Partial<Record<ExtensionActionName, (input: unknown) => unknown>>;

export interface ProjectWorld {
    /* The areas of the project the scenario runs in. */
    api: Project.ProjectApi;
    side: 'client' | 'server';
    /* How a refusal names the extension. */
    name: string;
    /* A canvas of the project, the one in front where there is a window. */
    canvas: Project.ViewRef;
    /* The events the machine tells this side of. */
    events: readonly ExtensionProjectEvent[];
    follow(names: readonly ExtensionProjectEvent[]): Promise<void>;
    /* The machine telling of an event in the project. */
    tell(name: ExtensionProjectEvent, payload: object): Promise<void>;
    heard(): Promise<{ name: string; payload: object }[]>;
}

/* What a scenario puts in the project and hears back of it, beside the actions the machine answers. */
export interface ProjectSeed {
    actions?: ActionAnswers;
    /* The text of each file of the project, by its path in the folder. */
    files?: Record<string, string>;
    /* Told of each write to the repository, with what the call named first. */
    changed?(call: string, what: unknown): void;
}

export type OpenProjectWorld = (permissions: Record<string, string>, seed?: ProjectSeed) => Promise<ProjectWorld>;

const REF: Project.NodeRef = { id: 'chat-1' };
const TURN: Project.TurnRef = { id: 'turn-1' };
const AT: Project.TextPosition = { line: 3, column: 7 };

// An overload answers its last form, which for a read is the one that asks for the version.
type ArgsOf<Name extends ExtensionProjectCall> = Name extends 'files.readText' | 'files.readBytes'
    ? [path: string]
    : Parameters<ExtensionProjectFunction<Name>>;

/* Arguments for every call, as an extension gives them. A first one that is a number is wrong for each. */
const ARGS: { readonly [Name in ExtensionProjectCall]: ArgsOf<Name> } = {
    'files.readText': ['notes.md'],
    'files.readBytes': ['logo.png'],
    'files.write': ['notes.md', 'Hi'],
    'files.writeBytes': ['logo.png', new Uint8Array([1])],
    'files.list': ['.'],
    'files.find': [{ extensions: ['md'] }],
    'files.search': ['hello', { extensions: ['md'] }],
    'files.createFolder': ['drafts'],
    'files.rename': ['notes.md', 'drafts/notes.md'],
    'files.remove': ['notes.md'],
    'files.watch': ['notes.md', () => undefined],
    'git.status': [],
    'git.repositories': [],
    'git.diff': ['notes.md'],
    'git.log': [{ path: 'notes.md', limit: 5 }],
    'git.refs': [{ repository: '.' }],
    'git.tags': [{ repository: '.' }],
    'git.blob': ['notes.md', { at: 'HEAD' }],
    'git.compare': ['main', 'topic', { limit: 5 }],
    'git.stage': [['notes.md']],
    'git.unstage': [['notes.md']],
    'git.commit': ['Say hello', { paths: ['notes.md'] }],
    'git.createBranch': ['topic', { from: 'main' }],
    'git.fetch': [{ repository: '.' }],
    'worktrees.list': [],
    'worktrees.diff': [{ branch: 'topic', repository: 'packages/lib' }],
    'worktrees.create': ['topic', { base: 'main' }],
    'canvas.nodes': [],
    'canvas.texts': [],
    'canvas.ownNodes': [{ type: 'probe' }],
    'canvas.createNote': ['Hi'],
    'canvas.createFile': ['notes.md'],
    'canvas.createBrowser': ['https://ruimte.app'],
    'canvas.createNode': ['probe'],
    'canvas.update': [REF, { title: 'New' }],
    'canvas.writeNote': [REF, 'Hi'],
    'canvas.createText': ['Hi'],
    'canvas.updateText': [REF, { text: 'Hello' }],
    'canvas.duplicate': [REF],
    'canvas.moveToView': [[REF], { id: 'view-1' }],
    'canvas.arrange': [[REF], 'row'],
    'canvas.group': [[REF]],
    'canvas.link': [REF, REF],
    'canvas.unlink': [REF, REF],
    'views.list': [],
    'views.create': [{ kind: 'canvas', name: 'New' }],
    'views.rename': [{ id: 'view-1' }, 'New'],
    'views.duplicate': [{ id: 'view-1' }],
    'views.setIcon': [{ id: 'view-1' }, 'rocket'],
    'drawings.read': [{ id: 'view-1' }],
    'drawings.edit': [{ id: 'view-1' }, { rev: 0, remove: ['el-1'] }],
    'diagrams.read': [{ id: 'view-1' }],
    'diagrams.write': [{ id: 'view-1' }, { rev: 0, title: 'Flow', direction: 'right', nodes: [], groups: [], edges: [] }],
    'chats.list': [],
    'chats.read': [REF],
    'chats.send': [REF, 'Hi'],
    'chats.inspect': [REF],
    'chats.search': ['hello', { limit: 5 }],
    'chats.turnDiff': [REF, TURN],
    'chats.stop': [REF],
    'chats.unqueue': [REF, TURN],
    'chats.configure': [REF, { model: 'sonnet' }],
    'chats.compact': [REF],
    'chats.fork': [REF, { after: TURN }],
    'chats.summarize': [REF],
    'plans.list': [REF],
    'plans.read': [REF, { plan: { id: 'plan-1' } }],
    'agents.list': [],
    'agents.run': ['Hi'],
    'agents.start': [{ prompt: 'Hi' }],
    'launches.list': [],
    'launches.read': [{ id: 'web' }],
    'launches.start': [{ id: 'web' }],
    'launches.restart': [{ id: 'web' }],
    'launches.stop': [{ id: 'web' }],
    'launches.create': [{ name: 'Web', kind: 'service', command: 'bun dev' }],
    'launches.edit': [{ id: 'web' }, { command: 'bun run dev' }],
    'routines.list': [],
    'routines.run': [{ id: 'nightly' }],
    'routines.pause': [{ id: 'nightly' }],
    'routines.resume': [{ id: 'nightly' }],
    'routines.create': [
        { title: 'Nightly', kind: 'agent', schedule: { kind: 'weekly', days: [1], time: '02:00' }, prompt: 'Read the logs', provider: 'claude' }
    ],
    'routines.edit': [{ id: 'nightly' }, { schedule: { kind: 'cron', expression: '0 3 * * *' } }],
    'artifacts.list': [],
    'artifacts.read': [{ id: 'report' }, { version: { id: 'version-1' } }],
    'artifacts.publish': [
        [
            { name: 'a.txt', text: 'a' },
            { name: 'a.png', bytes: new Uint8Array([137, 80, 78, 71]) }
        ],
        { title: 'Report' }
    ],
    'terminals.read': [REF],
    'terminals.open': [],
    'terminals.write': [REF, 'ls\n'],
    'terminals.stop': [REF],
    'terminals.close': [REF],
    'browser.inspect': [REF],
    'browser.navigate': [REF, 'https://ruimte.app'],
    'browser.back': [REF],
    'browser.forward': [REF],
    'browser.reload': [REF, { hard: true }],
    'browser.stop': [REF],
    'browser.screenshot': [REF],
    'devices.list': [],
    'devices.inspect': [REF],
    'devices.screenshot': [REF],
    'devices.tap': [REF, { x: 1, y: 1 }],
    'devices.launch': [REF, 'app.ruimte'],
    'devices.record': [REF, 5],
    'devices.start': [REF],
    'devices.swipe': [REF, { x: 1, y: 400 }, { x: 1, y: 100 }, { ms: 200 }],
    'devices.button': [REF, 'home'],
    'devices.type': [REF, 'Hi'],
    'devices.set': [REF, { appearance: 'dark', battery: { level: 20 }, location: null }],
    'devices.open': [REF, 'https://ruimte.app'],
    'devices.permission': [REF, 'app.ruimte', 'grant', 'camera'],
    'devices.push': [REF, 'app.ruimte', 'Done'],
    'devices.biometric': [REF, 'match', { sensor: 'face' }],
    'devices.setClipboard': [REF, 'Hi'],
    'devices.install': [REF, 'build/App.app'],
    'devices.media': [REF, ['logo.png']],
    'devices.terminate': [REF, 'app.ruimte'],
    'database.connections': [],
    'database.tables': [{ id: 'main' }, { schema: 'shop' }],
    'database.describe': [{ id: 'main' }, 'orders', { schema: 'shop' }],
    'database.query': [{ id: 'main' }, 'select 1'],
    'language.diagnostics': ['src/total.ts'],
    'language.problems': [],
    'language.hover': ['src/total.ts', AT],
    'language.definition': ['src/total.ts', AT],
    'language.references': ['src/total.ts', AT],
    'language.symbols': ['src/total.ts'],
    'context.read': [{ nodes: [REF] }],
    'processes.list': [{ limit: 1 }],
    'processes.alerts': [],
    'usage.summary': [{ from: '2026-12-01', to: '2026-12-02' }],
    'usage.limits': [],
    'providers.list': []
};

function ask(api: Project.ProjectApi, call: string, args: readonly unknown[] = ARGS[call as ExtensionProjectCall]): Promise<Project.Result<unknown>> {
    const [area, name] = call.split('.') as [keyof Project.ProjectApi, string];

    return (api[area] as unknown as Record<string, (...values: readonly unknown[]) => Promise<Project.Result<unknown>>>)[name]!(...args);
}

type ValueOf<Name extends ExtensionProjectCall> =
    ExtensionProjectFunction<Name> extends (...args: never[]) => Promise<Project.Result<infer Value>> ? Value : never;

const ARTIFACT: Project.ArtifactInfo = { id: 'report', title: 'Report', kind: 'report', key: null, createdAt: 1 };
const ARTIFACT_FILE: Project.ArtifactFileInfo = { name: 'a.txt', mime: 'text/plain', size: 1 };
const PAGE: Project.BrowserState = {
    node: REF,
    open: true,
    page: { url: 'https://ruimte.app', title: 'Ruimte', loading: false, canGoBack: true, canGoForward: false },
    error: null
};
const PHONE: Project.DeviceInfo = { name: 'iPhone', platform: 'ios', kind: 'simulator', runtime: 'iOS 27' };
// The first bytes of a PNG, which cross the wire as base64 and reach the extension as bytes again.
const PNG = new Uint8Array([137, 80, 78, 71]);
const TYPESCRIPT: Project.LanguageServerInfo = { kind: 'typescript', state: 'ready', message: null };
const SPAN: Project.CodeLocation = { path: 'src/total.ts', ...AT, endLine: 3, endColumn: 12 };
const PROBLEM: Project.CodeProblem = { ...SPAN, severity: 'error', server: 'typescript', source: 'ts', code: '2322', message: 'No number' };

/* What each call that is an action of the machine answers, in the shape the API promises. */
const ANSWERS: { readonly [Name in ExtensionActionCall]: ValueOf<Name> } = {
    'launches.list': [
        {
            id: 'web',
            name: 'Web',
            kind: 'service',
            state: 'running',
            exitCode: null,
            approved: true,
            port: 5173,
            url: 'http://localhost:5173',
            members: [{ id: 'api' }],
            source: null
        }
    ],
    'launches.read': 'Listening on 5173',
    'launches.start': undefined,
    'launches.restart': undefined,
    'launches.stop': undefined,
    'launches.create': { id: 'web' },
    'launches.edit': undefined,
    'routines.list': [{ id: 'nightly', title: 'Nightly', kind: 'agent', approved: true, paused: false, next: 2, lastRun: { state: 'done', at: 1 } }],
    'routines.run': { runId: 'run-1' },
    'routines.pause': undefined,
    'routines.resume': undefined,
    'routines.create': { id: 'nightly' },
    'routines.edit': undefined,
    'artifacts.list': [{ ...ARTIFACT, latest: { id: 'version-1', number: 1, createdAt: 1, files: [ARTIFACT_FILE] }, versions: 1 }],
    'artifacts.read': { artifact: ARTIFACT, version: { id: 'version-1', number: 1 }, file: ARTIFACT_FILE, text: 'a', truncated: false },
    'artifacts.publish': { artifact: ARTIFACT, version: { id: 'version-1', number: 1 }, existing: false },
    'browser.inspect': PAGE,
    'browser.navigate': undefined,
    'browser.back': undefined,
    'browser.forward': undefined,
    'browser.reload': undefined,
    'browser.stop': undefined,
    'browser.screenshot': PNG,
    'devices.list': [{ ...PHONE, id: 'phone-1', state: 'booted' }],
    'devices.inspect': {
        node: REF,
        device: PHONE,
        present: true,
        state: 'booted',
        screen: { width: 390, height: 844 },
        buttons: ['home'],
        can: { shot: true, input: true, type: true, launch: true }
    },
    'devices.screenshot': { png: PNG, width: 390, height: 844 },
    'devices.tap': undefined,
    'devices.launch': undefined,
    'devices.record': new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
    'devices.start': { state: 'booted', ready: true },
    'devices.swipe': undefined,
    'devices.button': undefined,
    'devices.type': undefined,
    'devices.set': undefined,
    'devices.open': undefined,
    'devices.permission': undefined,
    'devices.push': undefined,
    'devices.biometric': undefined,
    'devices.setClipboard': undefined,
    'devices.install': undefined,
    'devices.media': undefined,
    'devices.terminate': undefined,
    'database.tables': { schemas: ['shop'], tables: [{ schema: 'shop', name: 'orders', kind: 'table', rowEstimate: 12 }] },
    'database.describe': {
        schema: 'shop',
        name: 'orders',
        kind: 'table',
        columns: [{ name: 'id', type: 'int', nullable: false, defaultValue: null, autoIncrement: true, generated: false }],
        primaryKey: ['id'],
        indexes: [{ name: 'PRIMARY', columns: ['id'], unique: true, primary: true }],
        foreignKeys: [
            {
                name: 'orders_customer',
                columns: ['customer_id'],
                references: { schema: 'shop', table: 'customers', columns: ['id'] },
                onUpdate: null,
                onDelete: 'CASCADE'
            }
        ]
    },
    'language.diagnostics': { servers: [TYPESCRIPT], problems: [PROBLEM] },
    'language.problems': { problems: [PROBLEM], truncated: false, checked: true },
    'language.hover': { servers: [TYPESCRIPT], text: 'const total: number' },
    'language.definition': { servers: [TYPESCRIPT], locations: [SPAN], outside: 1 },
    'language.references': { servers: [TYPESCRIPT], locations: [SPAN], outside: 0 },
    'language.symbols': {
        servers: [TYPESCRIPT],
        symbols: [{ name: 'total', kind: 'constant', detail: null, depth: 0, line: 3, column: 7, endLine: 3, endColumn: 12 }]
    },
    'worktrees.list': {
        worktrees: [
            { branch: 'topic', repository: '.', absolutePath: '/work/worktrees/topic', nodes: [REF], from: 'main', changed: 1, untracked: 0, ahead: 2 }
        ],
        truncated: false
    },
    'worktrees.diff': {
        branch: 'topic',
        from: 'main',
        files: [{ path: 'notes.md', diff: '@@ -1 +1 @@\n-Hi\n+Hello\n', added: 1, deleted: 1, binary: false }],
        truncated: false
    },
    'chats.inspect': {
        id: 'chat-1',
        title: 'Import',
        provider: 'claude',
        model: 'sonnet',
        mode: 'supervised',
        working: false,
        queued: 0,
        waitsOn: null,
        subagents: 0,
        background: 0
    }
};

/* What every world's machine holds for the reads that are no action: one repository and one database. */
export const HOLDS = {
    status: {
        repository: true,
        live: true,
        root: '.',
        branch: 'main',
        upstream: 'origin/main',
        ahead: 1,
        behind: 0,
        files: [{ path: 'notes.md', state: 'unstaged', status: 'M', added: 1, deleted: 0, binary: false }],
        truncated: false
    },
    diff: { path: 'notes.md', diff: '@@ -1 +1 @@\n-Hi\n+Hello\n', added: 1, deleted: 1, binary: false, kind: null },
    repositories: {
        repositories: [
            { folder: '.', name: 'shop', root: '.', branch: 'main' },
            { folder: 'packages/lib', name: 'packages/lib', root: 'packages/lib', branch: null }
        ],
        truncated: false
    },
    log: {
        commits: [
            {
                hash: 'abc1234',
                shortHash: 'abc',
                subject: 'Say hello',
                body: 'To everyone.',
                author: 'Ada',
                at: 1000,
                refs: [
                    { name: 'main', kind: 'local' },
                    { name: 'v1.0.0', kind: 'tag' }
                ]
            }
        ],
        truncated: true
    },
    tags: { tags: [{ name: 'v1.0.0', commit: 'abc1234', message: 'The first', at: 1000 }], truncated: false },
    refs: {
        refs: [
            { name: 'main', kind: 'local', current: true, default: true, commit: 'abc1234', at: 1000, inWorktree: false },
            { name: 'topic', kind: 'local', current: false, default: false, commit: 'def5678', at: 2000, inWorktree: true }
        ],
        truncated: false
    },
    blob: { commit: 'abc1234', path: 'notes.md', text: 'Hi\n', symlink: false },
    compare: {
        from: 'abc1234',
        to: 'def5678',
        base: 'abc1234',
        files: [{ path: 'notes.md', diff: '@@ -1 +1 @@\n-Hi\n+Hello\n', added: 1, deleted: 1, binary: false, kind: null }],
        truncated: false,
        onlyInFrom: { commits: [], truncated: false },
        onlyInTo: {
            commits: [{ hash: 'def5678', shortHash: 'def', subject: 'Say hello', body: '', author: 'Ada', at: 2000, refs: [{ name: 'topic', kind: 'local' }] }],
            truncated: false
        }
    },
    commit: { hash: 'def5678' },
    branch: { commit: 'abc1234' },
    worktree: { branch: 'topic', repository: '.', absolutePath: '/work/worktrees/topic', created: true },
    connections: [{ id: 'main', name: 'Main' }],
    rows: { columns: ['one'], rows: [[1]], hasMore: false },
    found: {
        matches: [{ chat: REF, title: 'Import', item: 'item-1', author: 'agent', snippet: 'Say hello', start: 4, length: 5, at: 1000 }],
        truncated: false,
        unread: [{ id: 'chat-9' }]
    },
    // A file outside the project folder or in a `.ruimte` is named and counted, and its contents stay on the machine.
    turnDiff: {
        files: [
            { path: 'notes.md', change: 'changed', added: 1, deleted: 1, diff: '@@ -1 +1 @@\n-Hi\n+Hello\n' },
            { path: '../other/a.txt', change: 'changed', added: 1, deleted: 0, diff: '' },
            { path: 'packages/lib/.ruimte/private/project.json', change: 'changed', added: 1, deleted: 0, diff: '' }
        ],
        truncated: false
    },
    plan: {
        id: 'plan-1',
        title: 'Import',
        kind: 'steps',
        done: 1,
        total: 2,
        createdAt: 1000,
        summary: null,
        status: 'Halfway',
        items: [
            { id: 'step-1', type: 'step', title: 'Read', description: null, state: 'done', note: 'Read it', items: [] },
            { id: 'step-2', type: 'step', title: 'Write', description: null, state: 'open', note: null, items: [] }
        ]
    },
    // `chat-1` is a fork of `chat-0`, and what is sent to it waits for the turn before it.
    sent: { turn: { id: 'turn-2' }, queued: true },
    fork: { id: 'chat-fork' },
    summarized: { turn: { id: 'turn-3' }, original: { id: 'chat-0' } },
    processes: {
        at: 1000,
        cpu: 12.5,
        memoryUsed: 4096,
        memoryTotal: 8192,
        nodes: [{ node: REF, cpu: 50, memory: 2048, processes: [{ pid: 200, name: 'claude', cpu: 40, memory: 1024 }], more: 1 }]
    },
    alerts: [{ node: REF, kind: 'memory', process: 'claude', since: 1000, value: 2048 }],
    usage: {
        from: '2026-12-01',
        to: '2026-12-02',
        tokens: 30,
        costUsd: 0.5,
        sessions: 2,
        models: [
            { provider: 'claude', model: 'sonnet', tokens: 20, costUsd: 0.5 },
            { provider: 'codex', model: 'unpriced', tokens: 10, costUsd: null }
        ],
        project: { tokens: 20, costUsd: 0.5 }
    },
    limits: [{ provider: 'claude', plan: 'max', windows: [{ label: '5 hours', used: 0.25, resetsAt: 2000 }] }],
    providers: [{ id: 'claude', name: 'Claude', models: [{ id: 'sonnet', name: 'Sonnet' }] }]
} satisfies {
    processes: ValueOf<'processes.list'>;
    alerts: ValueOf<'processes.alerts'>;
    usage: ValueOf<'usage.summary'>;
    limits: ValueOf<'usage.limits'>;
    providers: ValueOf<'providers.list'>;
    found: ValueOf<'chats.search'>;
    turnDiff: ValueOf<'chats.turnDiff'>;
    plan: ValueOf<'plans.read'>;
    sent: ValueOf<'chats.send'>;
    fork: ValueOf<'chats.fork'>;
    summarized: ValueOf<'chats.summarize'>;
    status: ValueOf<'git.status'>;
    repositories: ValueOf<'git.repositories'>;
    tags: ValueOf<'git.tags'>;
    diff: ValueOf<'git.diff'>;
    log: ValueOf<'git.log'>;
    refs: ValueOf<'git.refs'>;
    blob: ValueOf<'git.blob'>;
    compare: ValueOf<'git.compare'>;
    commit: ValueOf<'git.commit'>;
    branch: ValueOf<'git.createBranch'>;
    worktree: ValueOf<'worktrees.create'>;
    connections: ValueOf<'database.connections'>;
    rows: ValueOf<'database.query'>;
};

/* What the machine tells of each event, without the `project` that `server/` reads beside it. */
const NODE: Project.NodeInfo = {
    id: 'note-9',
    kind: 'note',
    title: 'Nine',
    color: null,
    bounds: { x: 0, y: 0, width: 320, height: 200 },
    group: null,
    hidden: false,
    view: { id: 'view-1' },
    machine: null,
    linkedTo: []
};
const EVENTS: { readonly [Name in ExtensionProjectEvent]: Project.ProjectEvents[Name] } = {
    'node.added': { node: NODE },
    'node.changed': { node: NODE },
    'node.removed': { node: { id: NODE.id } },
    'view.added': { view: { id: 'view-9', kind: 'canvas', name: 'Nine', icon: null } },
    'view.changed': { view: { id: 'view-9', kind: 'canvas', name: 'Ten', icon: 'rocket' } },
    'view.removed': { view: { id: 'view-9' } },
    'agent.status': { node: REF, status: 'running', activity: 'turn' },
    'terminal.exited': { terminal: { id: 'terminal-9' }, exitCode: 0 },
    'chat.turnFinished': { chat: REF, turn: TURN, end: 'done' },
    'chat.event': { chat: REF, seq: 4, change: 'item', item: 'item-1' },
    'launch.status': { launch: { id: 'web' }, state: 'running', exitCode: null },
    'routine.finished': { routine: { id: 'nightly' }, runId: 'run-1', state: 'done' },
    'artifact.published': { artifact: { id: 'report' }, version: { id: 'version-1' } },
    'git.changed': { paths: ['notes.md'] },
    'project.opened': { project: { id: 'project-9', name: 'Nine', folder: '/work/nine' } },
    'project.closed': { project: { id: 'project-9' } }
};

/* The chats of `HOLDS` as a test host takes them, once it held each call to what the extension may do. */
export function chatAnswers() {
    const { items: _items, summary: _summary, status: _status, ...summary } = HOLDS.plan;

    return {
        'chats.search': () => HOLDS.found,
        'chats.turnDiff': () => HOLDS.turnDiff,
        'chats.send': () => HOLDS.sent,
        'chats.unqueue': () => true,
        'chats.configure': () => undefined,
        'chats.compact': () => undefined,
        'chats.fork': () => HOLDS.fork,
        'chats.summarize': () => HOLDS.summarized,
        'plans.list': () => [summary],
        'plans.read': () => HOLDS.plan
    } satisfies TestProjectAnswers;
}

/* What runs on the machine of `HOLDS` and what it used, as a test host takes them. */
export function machineAnswers() {
    return {
        'processes.list': () => HOLDS.processes,
        'processes.alerts': () => HOLDS.alerts,
        'usage.summary': () => HOLDS.usage,
        'usage.limits': () => HOLDS.limits,
        'providers.list': () => HOLDS.providers
    } satisfies TestProjectAnswers;
}

/* The repository of `HOLDS` as a test host takes it, which tells `changed` of each write. */
export function repositoryAnswers(changed: ProjectSeed['changed'] = () => undefined): TestProjectAnswers {
    return {
        'git.status': () => HOLDS.status,
        'git.repositories': () => HOLDS.repositories,
        'git.tags': () => HOLDS.tags,
        'git.diff': () => HOLDS.diff,
        'git.log': () => HOLDS.log,
        'git.refs': () => HOLDS.refs,
        'git.blob': () => HOLDS.blob,
        'git.compare': () => HOLDS.compare,
        'git.stage': (paths) => changed('git.stage', paths),
        'git.unstage': (paths) => changed('git.unstage', paths),
        'git.commit': (message, options) => {
            changed('git.commit', { message, paths: options?.paths });

            return HOLDS.commit;
        },
        'git.createBranch': (name) => {
            changed('git.createBranch', name);

            return HOLDS.branch;
        },
        'git.fetch': () => changed('git.fetch', undefined),
        'worktrees.create': (branch) => {
            changed('worktrees.create', branch);

            return HOLDS.worktree;
        }
    };
}

/* The files whose contents a git call reads or puts in the index, for a world that holds them as the machine does. */
export function contentsNamedBy(call: string, args: readonly unknown[]): readonly string[] {
    switch (call) {
        case 'git.diff':
        case 'git.blob':
            return [args[0] as string];
        case 'git.stage':
        case 'git.unstage':
            return args[0] as string[];
        case 'git.commit':
            return (args[1] as { paths?: string[] } | undefined)?.paths ?? [];
        default:
            return [];
    }
}

/* The same answers by the call of each action, which is how a test host takes them. */
export function answersOf(actions: ActionAnswers): Pick<TestProjectAnswers, ExtensionActionCall & keyof TestProjectAnswers> {
    return Object.fromEntries(
        (Object.keys(ANSWERS) as ExtensionActionCall[]).flatMap((call) => {
            const run = actions[extensionCallAction(call, ARGS[call])!.action];

            return run === undefined ? [] : [[call, (...args: unknown[]) => extensionCallAnswer(call, run(extensionCallAction(call, args)!.input))]];
        })
    );
}

function granted(permissions: readonly (string | null)[]): Record<string, string> {
    return Object.fromEntries(permissions.flatMap((permission) => (permission === null ? [] : [[permission, 'Uses it']])));
}

function valueOf<Value>(result: Project.Result<Value>): Value {
    if (!result.ok) {
        throw new Error(`${result.error.code}: ${result.error.message}`);
    }

    return result.value;
}

/* The code of a refusal, or null for an answer. */
async function codeOf(answer: Promise<Project.Result<unknown>>): Promise<Project.ExtensionErrorCode | null> {
    const result = await answer;

    return result.ok ? null : result.error.code;
}

export function projectContract(open: OpenProjectWorld): void {
    describe('the project contract', () => {
        test('refuses every call of a project without its permission, before anything else', async () => {
            const { api, name } = await open({});

            for (const call of EXTENSION_PROJECT_CALL_NAMES) {
                const permission = EXTENSION_PROJECT_CALLS[call];

                if (permission !== null) {
                    const message = `${name} did not ask for the permission ${permission} in its manifest`;

                    expect({ call, answer: await ask(api, call) }).toEqual({ call, answer: { ok: false, error: { code: 'permission-denied', message } } });
                }
            }
        });

        test('throws for an argument of the wrong shape, whichever call it is for', async () => {
            const { api } = await open(granted(Object.values(EXTENSION_PROJECT_CALLS)));

            for (const call of EXTENSION_PROJECT_CALL_NAMES.filter((each) => ARGS[each].length > 0)) {
                const thrown = await ask(api, call, [42, ...ARGS[call].slice(1)]).then(
                    () => null,
                    (e: Error) => e.name
                );

                expect({ call, thrown }).toEqual({ call, thrown: 'TypeError' });
            }
        });

        test('answers each call that is an action of the machine with what the machine answered, in the shape its type promises', async () => {
            const calls = Object.keys(ANSWERS) as ExtensionActionCall[];
            const asked: unknown[] = [];
            const actions: ActionAnswers = Object.fromEntries(
                calls.map((call) => [
                    extensionCallAction(call, ARGS[call])!.action,
                    (input: unknown) => {
                        asked.push(input);

                        return extensionCallOutput(call, ANSWERS[call]);
                    }
                ])
            );
            const { api } = await open(granted(calls.map((call) => EXTENSION_PROJECT_CALLS[call])), { actions });

            for (const call of calls) {
                expect({ call, answer: await ask(api, call) }).toEqual({ call, answer: { ok: true, value: ANSWERS[call] } });
            }

            expect(asked).toEqual(calls.map((call) => extensionCallAction(call, ARGS[call])!.input));
        });

        test('reads the repository and the databases of a project', async () => {
            const { api } = await open(granted(['git.read', 'database.read']));

            expect(await api.git.status()).toEqual({ ok: true, value: HOLDS.status });
            expect(await api.git.diff('notes.md')).toEqual({ ok: true, value: HOLDS.diff });
            expect(await api.git.log()).toEqual({ ok: true, value: HOLDS.log });
            expect(await api.git.repositories()).toEqual({ ok: true, value: HOLDS.repositories });
            expect(await api.git.refs()).toEqual({ ok: true, value: HOLDS.refs });
            expect(await api.git.tags()).toEqual({ ok: true, value: HOLDS.tags });
            expect(await api.git.blob('notes.md')).toEqual({ ok: true, value: HOLDS.blob });
            expect(await api.git.compare('main', 'topic')).toEqual({ ok: true, value: HOLDS.compare });
            expect(await api.database.connections()).toEqual({ ok: true, value: HOLDS.connections });
            expect(await api.database.query({ id: 'main' }, 'select 1')).toEqual({ ok: true, value: HOLDS.rows });
        });

        test('stages, commits, branches and fetches in a repository, and makes a worktree of it', async () => {
            const changed: [string, unknown][] = [];
            const { api } = await open(granted(['git.write', 'worktrees.write']), { changed: (call, what) => void changed.push([call, what]) });

            expect(await api.git.stage(['notes.md', 'a.md'])).toEqual({ ok: true, value: undefined });
            expect(await api.git.unstage(['a.md'])).toEqual({ ok: true, value: undefined });
            expect(await api.git.commit('Say hello')).toEqual({ ok: true, value: HOLDS.commit });
            expect(await api.git.commit('Say it again', { paths: ['a.md'] })).toEqual({ ok: true, value: HOLDS.commit });
            expect(await api.git.createBranch('topic', { from: 'main' })).toEqual({ ok: true, value: HOLDS.branch });
            expect(await api.git.fetch()).toEqual({ ok: true, value: undefined });
            expect(await api.worktrees.create('topic')).toEqual({ ok: true, value: HOLDS.worktree });
            expect(changed).toEqual([
                ['git.stage', ['notes.md', 'a.md']],
                ['git.unstage', ['a.md']],
                ['git.commit', { message: 'Say hello', paths: undefined }],
                ['git.commit', { message: 'Say it again', paths: ['a.md'] }],
                ['git.createBranch', 'topic'],
                ['git.fetch', undefined],
                ['worktrees.create', 'topic']
            ]);
            expect(await api.git.stage(['notes.md'], { repository: '../other' })).toMatchObject({ ok: false, error: { code: 'outside-project' } });
            expect(changed).toHaveLength(7);
        });

        test('hands git no contents of a file that files refuses, and puts none of it in the index', async () => {
            const changed: string[] = [];
            const { api } = await open(granted(['git.read', 'git.write']), { changed: (call) => void changed.push(call) });
            const closed = [
                ['.git/config', 'refused'],
                ['.ruimte/private/project.json', 'refused'],
                ['packages/lib/.ruimte/project.json', 'refused'],
                ['../other/notes.md', 'outside-project']
            ] as const;

            for (const [path, code] of closed) {
                const answers = await Promise.all(
                    [
                        api.git.diff(path),
                        api.git.diff(path, { staged: true }),
                        api.git.blob(path),
                        api.git.stage(['notes.md', path]),
                        api.git.unstage([path]),
                        api.git.commit('Say hello', { paths: [path] })
                    ].map(codeOf)
                );

                expect({ path, answers }).toEqual({ path, answers: Array.from({ length: 6 }, () => code) });
            }

            expect(changed).toEqual([]);
        });

        test('names the argument and its limit when a call takes less than it was given', async () => {
            const { api } = await open(granted(['git.read', 'git.write', 'chats.read', 'notifications.send']));
            const thrown = (answer: Promise<unknown>): Promise<string> =>
                answer.then(
                    () => 'it answered',
                    (e: Error) => `${e.name}: ${e.message}`
                );

            expect(await thrown(api.git.log({ limit: 1001 }))).toContain('git.log: limit is at most 1000');
            expect(await thrown(api.git.log({ limit: 0 }))).toContain('git.log: limit is more than 0');
            expect(await thrown(api.git.stage([]))).toContain('git.stage: the first argument is empty');
            expect(await thrown(api.chats.search('x'.repeat(257)))).toContain('chats.search: the first argument is at most 256 characters');
        });

        test('throws for an option a call does not have and names the one it meant, and takes a ref that holds more', async () => {
            const { api } = await open(granted(['files.read', 'git.read', 'agents.start', 'worktrees.write', 'chats.read']));
            const thrown = async (call: () => Promise<unknown>): Promise<string> => {
                try {
                    await call();

                    return 'it answered';
                } catch (e) {
                    return (e as Error).message;
                }
            };
            const typo = <Options>(options: object): Options => options as Options;

            expect(await thrown(() => api.files.find(typo({ extension: ['ts'] })))).toContain(
                'files.find has no option "extension", did you mean "extensions"?'
            );
            expect(await thrown(() => api.git.log(typo({ colour: true })))).toMatch(/git\.log has no option "colour"$/);
            expect(await thrown(() => api.agents.start(typo({ prompt: 'Hi', worktree: { brnach: 'topic' } })))).toContain(
                'agents.start has no option "worktree.brnach", did you mean "worktree.branch"?'
            );
            expect(await thrown(() => api.chats.read(typo({ id: 'chat-1', kind: 'chat', title: 'Chat' })))).toBe('it answered');
        });

        test('lists, finds, reads and writes the files of a project by paths from its folder, and writes over nothing that changed', async () => {
            const { api } = await open(granted(['files.read', 'files.write']), {
                files: { 'notes/today.md': 'Hello', 'notes/sub/deep.md': 'Deep', 'src/app.ts': 'export {};', '.git/config': 'hello' }
            });
            const refused = (code: string) => ({ ok: false, error: { code } });
            const bytes = new Uint8Array([137, 80, 78, 71, 0, 255]);

            expect(await api.files.list('notes')).toEqual({
                ok: true,
                value: {
                    entries: [
                        { path: 'notes/sub', name: 'sub', kind: 'directory' },
                        { path: 'notes/today.md', name: 'today.md', kind: 'file' }
                    ],
                    truncated: false
                }
            });
            expect(await api.files.find({ extensions: ['md'] })).toEqual({
                ok: true,
                value: { paths: ['notes/sub/deep.md', 'notes/today.md'], truncated: false }
            });
            expect(await api.files.find({ globs: ['**/*.md'], folder: 'notes', limit: 1 })).toEqual({
                ok: true,
                value: { paths: ['notes/sub/deep.md'], truncated: true }
            });
            expect(await codeOf(api.files.find({ folder: '.git' }))).toBe('refused');
            expect(await codeOf(api.files.search('Hello', { folder: '.ruimte' }))).toBe('refused');

            const read = valueOf(await api.files.readText('notes/today.md', { version: true }));

            expect(read.text).toBe('Hello');

            const written = valueOf(await api.files.write('notes/today.md', 'Mine', { version: read.version }));

            expect(await api.files.write('notes/today.md', 'Late', { version: read.version })).toMatchObject(refused('conflict'));
            expect(await api.files.readText('notes/today.md', { version: true })).toEqual({ ok: true, value: { text: 'Mine', version: written } });

            const logo = valueOf(await api.files.writeBytes('assets/logo.png', bytes));

            expect(await api.files.writeBytes('assets/logo.png', bytes)).toMatchObject(refused('exists'));
            expect(valueOf(await api.files.readBytes('assets/logo.png'))).toEqual(bytes);
            expect(await api.files.readBytes('assets/logo.png', { version: true })).toEqual({ ok: true, value: { bytes, version: logo } });

            for (const answer of [
                await api.files.readText('.git/config'),
                await api.files.readBytes('.git/config'),
                await api.files.list('.git'),
                await api.files.write('.git/config', 'Hi'),
                await api.files.writeBytes('.ruimte/logo.png', bytes)
            ]) {
                expect(answer).toMatchObject(refused('refused'));
            }

            for (const answer of [await api.files.readText('../secret'), await api.files.list('..'), await api.files.write('../secret', 'Hi')]) {
                expect(answer).toMatchObject(refused('outside-project'));
            }

            expect(await api.files.readText('gone.md')).toMatchObject(refused('not-found'));
        });

        test('searches the files of a project, makes a folder, and moves a file and removes it', async () => {
            const { api } = await open(granted(['files.read', 'files.write']), {
                files: { 'notes.md': 'First\nSay hello', 'taken.md': 'Taken', '.git/config': 'hello' }
            });
            const found = (path: string) => ({
                ok: true as const,
                value: { matches: [{ path, line: 2, column: 5, length: 5, text: 'Say hello' }], truncated: false }
            });
            const refused = (code: string) => ({ ok: false, error: { code } });

            expect(await api.files.search('hello')).toEqual(found('notes.md'));
            expect(await api.files.createFolder('drafts')).toEqual({ ok: true, value: undefined });
            expect(await api.files.createFolder('drafts')).toMatchObject(refused('exists'));
            expect(await api.files.rename('notes.md', 'taken.md')).toMatchObject(refused('exists'));
            expect(await api.files.rename('notes.md', '.git/notes.md')).toMatchObject(refused('refused'));
            expect(await api.files.rename('notes.md', '../notes.md')).toMatchObject(refused('outside-project'));
            expect(await api.files.rename('notes.md', 'drafts/kept.md')).toEqual({ ok: true, value: undefined });
            expect(await api.files.search('hello')).toEqual(found('drafts/kept.md'));
            expect(await api.files.remove('.git/config')).toMatchObject(refused('refused'));
            expect(await api.files.remove('drafts/kept.md')).toEqual({ ok: true, value: true });
            expect(await api.files.remove('drafts/kept.md')).toMatchObject(refused('not-found'));
            expect(await api.files.search('hello')).toEqual({ ok: true, value: { matches: [], truncated: false } });
        });

        test('moves and removes no folder that holds the state of a repository or of Ruimte deeper down', async () => {
            const { api } = await open(granted(['files.read', 'files.write']), {
                files: { 'vendor/lib/.git/config': '[core]', 'packages/shop/.ruimte/project.json': '{}', 'src/app.ts': 'export {};' }
            });

            for (const path of ['vendor', 'packages/shop', 'packages/shop/.ruimte/project.json']) {
                expect({ path, code: await codeOf(api.files.rename(path, 'taken')) }).toEqual({ path, code: 'refused' });
                expect({ path, code: await codeOf(api.files.remove(path)) }).toEqual({ path, code: 'refused' });
            }

            expect(await api.files.rename('src', 'taken')).toEqual({ ok: true, value: undefined });
        });

        test('puts nodes on a canvas it names, reads them back and changes only what is there', async () => {
            const { api, canvas } = await open(granted(['canvas.write', 'context.read']));
            const place = { view: canvas };
            const note = valueOf(await api.canvas.createNote('Short', { ...place, title: 'Summary', color: 'blue' }));
            const page = valueOf(await api.canvas.createBrowser('https://ruimte.app/', { beside: note }));
            const own = valueOf(await api.canvas.createNode('probe', { ...place, title: 'Count', data: { count: 1 } }));
            const read = async (id: string) => valueOf(await api.canvas.nodes(place)).find((node) => node.id === id);

            expect(await read(note.id)).toMatchObject({ kind: 'note', title: 'Summary', color: 'blue', view: canvas });
            expect(await read(page.id)).toMatchObject({ kind: 'browser', url: 'https://ruimte.app/' });
            expect(valueOf(await api.canvas.ownNodes({ type: 'probe' })).find((node) => node.id === own.id)).toEqual({
                id: own.id,
                type: 'probe',
                title: 'Count',
                data: { count: 1 },
                version: expect.any(String),
                dataVersion: 1,
                view: canvas
            });

            expect(await api.canvas.link(note, page)).toEqual({ ok: true, value: undefined });
            expect((await read(note.id))?.linkedTo).toEqual([page]);
            expect(await api.canvas.unlink(note, page)).toEqual({ ok: true, value: undefined });
            expect((await read(note.id))?.linkedTo).toEqual([]);
            expect(await api.canvas.writeNote(note, 'Longer')).toEqual({ ok: true, value: undefined });
            expect(await api.canvas.update(note, { title: 'Report', x: 40, y: 80 })).toEqual({ ok: true, value: undefined });
            expect(await read(note.id)).toMatchObject({ title: 'Report', bounds: { x: 40, y: 80 } });
            expect(await api.canvas.update(own, { data: { count: 2 }, dataVersion: 2 })).toEqual({ ok: true, value: undefined });
            expect(valueOf(await api.canvas.ownNodes()).find((node) => node.id === own.id)).toMatchObject({ data: { count: 2 }, dataVersion: 2 });
            expect(await api.canvas.arrange([note, page], 'column')).toEqual({ ok: true, value: undefined });

            const below = (await read(page.id))!.bounds.y - (await read(note.id))!.bounds.y;

            expect(below).toBeGreaterThan(0);

            const group = valueOf(await api.canvas.group([note, page]));

            expect((await read(note.id))?.group).toEqual(group);

            expect(await codeOf(api.canvas.writeNote(page, 'Hi'))).toBe('refused');
            expect(await codeOf(api.canvas.update(note, { data: 1 }))).toBe('refused');
            expect(await codeOf(api.canvas.link(note, { id: 'gone' }))).toBe('not-found');
            expect(await codeOf(api.canvas.createNote('Hi', { beside: { id: 'gone' } }))).toBe('not-found');
            expect(await codeOf(api.canvas.createNote('Hi', { view: { id: 'gone' } }))).toBe('no-canvas');
            expect(await codeOf(api.canvas.nodes({ view: { id: 'gone' } }))).toBe('no-canvas');
        });

        test('writes the data of its node over the version it read, and over nothing the other side wrote since', async () => {
            const { api, canvas } = await open(granted(['canvas.write', 'context.read']));
            const own = valueOf(await api.canvas.createNode('probe', { view: canvas, title: 'Count', data: { count: 1, by: 'a' } }));
            const note = valueOf(await api.canvas.createNote('Hi', { view: canvas }));
            const read = async () => valueOf(await api.canvas.ownNodes()).find((node) => node.id === own.id)!;
            const { version } = await read();

            expect(await api.canvas.update(own, { title: 'Counted' })).toEqual({ ok: true, value: undefined });
            // A title is no data, and the same data has the same version in whatever order its keys came.
            expect(await api.canvas.update(own, { data: { by: 'a', count: 1 }, version })).toEqual({ ok: true, value: undefined });
            expect((await read()).version).toBe(version);
            expect(await api.canvas.update(own, { data: { count: 2 }, version })).toEqual({ ok: true, value: undefined });
            expect(await codeOf(api.canvas.update(own, { title: 'Late', data: { count: 9 }, version }))).toBe('conflict');
            expect(await read()).toMatchObject({ title: 'Counted', data: { count: 2 } });
            expect((await read()).version).not.toBe(version);
            // Without a version the last write wins, as before.
            expect(await api.canvas.update(own, { data: { count: 3 } })).toEqual({ ok: true, value: undefined });
            expect(await codeOf(api.canvas.update(note, { title: 'Mine', version }))).toBe('refused');
        });

        test('keeps data of any shape as it was given, and names its shape only along with it', async () => {
            const { api, canvas } = await open(granted(['canvas.write', 'context.read']));
            // Read as bytes, this would come back as an array of them.
            const data = { file: { $bytes: 'YQ==' }, list: [{ $$bytes: 'YQ==' }] };
            const own = valueOf(await api.canvas.createNode('probe', { view: canvas, data }));
            const read = async () => valueOf(await api.canvas.ownNodes()).find((node) => node.id === own.id)!;

            expect((await read()).data).toEqual(data);
            expect(await api.canvas.update(own, { data: { $bytes: 'YQ==' }, dataVersion: 3 })).toEqual({ ok: true, value: undefined });
            expect(await read()).toMatchObject({ data: { $bytes: 'YQ==' }, dataVersion: 3 });
            await expect(api.canvas.update(own, { dataVersion: 4 })).rejects.toThrow('canvas.update');
            expect((await read()).dataVersion).toBe(3);
        });

        test('lists every agent of the project with what it does now, and no terminal without one', async () => {
            const { api, canvas } = await open(granted(['agents.status', 'agents.start', 'chats.control', 'terminals.control']));
            const doing = async (id: string) => valueOf(await api.agents.list()).find((agent) => agent.id === id);

            expect(await doing(REF.id)).toMatchObject({ kind: 'chat', status: 'idle', activity: null });

            const own = valueOf(await api.agents.start({ prompt: 'Hi', title: 'Helper', view: canvas }));
            const terminal = valueOf(await api.terminals.open());

            expect(await doing(own.id)).toEqual({ id: own.id, title: 'Helper', kind: 'chat', provider: 'claude', status: 'running', activity: 'turn' });
            expect(await doing(terminal.id)).toBeUndefined();
            expect(await api.chats.stop(own)).toEqual({ ok: true, value: true });
            expect(await doing(own.id)).toMatchObject({ status: 'idle', activity: null });
        });

        test('runs a command in a terminal of its own, hears it end with its exit code, and takes away only that terminal', async () => {
            const world = await open(granted(['terminals.control', 'terminals.read', 'context.read', 'canvas.write']));
            const { api } = world;

            await world.follow(['terminal.exited']);

            // On the canvas in front, or a view of its own from `server/`, which has none.
            const tests = valueOf(await api.terminals.open({ command: 'bun test', title: 'Tests' }));

            expect(await api.terminals.read(tests)).toEqual({ ok: true, value: expect.any(String) });

            await world.tell('terminal.exited', { terminal: tests, exitCode: 3 });

            expect(await world.heard()).toEqual([{ name: 'terminal.exited', payload: expect.objectContaining({ terminal: tests, exitCode: 3 }) }]);
            expect(await api.terminals.stop(tests)).toEqual({ ok: true, value: false });

            const stands = async (id: string) => [...valueOf(await api.canvas.nodes()), ...valueOf(await api.views.list())].some((each) => each.id === id);

            expect(await stands(tests.id)).toBe(true);
            expect(await api.terminals.close(tests)).toEqual({ ok: true, value: undefined });
            expect(await stands(tests.id)).toBe(false);
            expect(await codeOf(api.terminals.close(tests))).toBe('not-found');
            // One the extension ends itself was cut short, so it has no exit code.
            const server = valueOf(await api.terminals.open({ command: 'bun dev' }));

            expect(await api.terminals.close(server)).toEqual({ ok: true, value: undefined });
            expect((await world.heard()).slice(1)).toEqual([
                { name: 'terminal.exited', payload: expect.objectContaining({ terminal: server, exitCode: null }) }
            ]);
            expect(await codeOf(api.terminals.close(REF))).toBe('refused');
            await expect(api.terminals.open({ command: 'bun dev', profile: 'probe-shell' })).rejects.toThrow('terminals.open');
        });

        test('reads the nodes it names and those on the view it names, each once, and nothing when it names neither', async () => {
            const { api, canvas } = await open(granted(['canvas.write', 'context.read']));
            const note = valueOf(await api.canvas.createNote('Short', { view: canvas }));
            const ids = async (of: Parameters<typeof api.context.read>[0]) => valueOf(await api.context.read(of)).map((source) => source.id);
            const onCanvas = await ids({ view: canvas });

            expect(await ids({})).toEqual([]);
            expect(await ids({ nodes: [note] })).toEqual([note.id]);
            expect(onCanvas.filter((id) => id === note.id)).toHaveLength(1);
            expect(await ids({ nodes: [note], view: canvas })).toEqual(onCanvas);
            expect(await ids({ view: { id: 'gone' } })).toEqual([]);
        });

        test('tells a node that moves to another canvas, gets a line or joins a group as changed, and nothing of the text of a note', async () => {
            const world = await open(granted(['canvas.write', 'context.read', 'views.write']));
            const { api, canvas } = world;
            const note = valueOf(await api.canvas.createNote('Short', { view: canvas }));
            const other = valueOf(await api.canvas.createNote('Other', { view: canvas }));

            await world.follow(['node.added', 'node.changed', 'node.removed']);

            let told = 0;
            const since = async (): Promise<string[]> => {
                const heard = await world.heard();
                const lines = heard.slice(told).map(({ name, payload }) => `${name} ${(payload as { node: Project.NodeRef }).node.id}`);

                told = heard.length;

                return lines.toSorted();
            };

            valueOf(await api.canvas.writeNote(note, 'Longer'));
            expect(await since()).toEqual([]);

            valueOf(await api.canvas.link(note, other));
            expect(await since()).toEqual([`node.changed ${note.id}`, `node.changed ${other.id}`].toSorted());

            const group = valueOf(await api.canvas.group([note, other]));

            expect(await since()).toEqual([`node.added ${group.id}`, `node.changed ${note.id}`, `node.changed ${other.id}`].toSorted());

            const next = valueOf(await api.views.create({ kind: 'canvas', name: 'Next' }));

            valueOf(await api.canvas.moveToView([note, other], next));
            expect(await since()).toEqual([`node.changed ${note.id}`, `node.changed ${other.id}`].toSorted());
        });

        test('writes text on a canvas, colors and copies a node and moves nodes to another canvas, and cuts no line without being told', async () => {
            const { api, canvas } = await open(granted(['canvas.write', 'context.read', 'views.write']));
            const place = { view: canvas };
            const on = async (view: Project.ViewRef) => valueOf(await api.canvas.nodes({ view }));
            const read = async (id: string, view = canvas) => (await on(view)).find((node) => node.id === id);
            const note = valueOf(await api.canvas.createNote('Short', { ...place, title: 'Summary' }));
            const page = valueOf(await api.canvas.createBrowser('https://ruimte.app/', { beside: note }));
            const own = valueOf(await api.canvas.createNode('probe', { ...place, data: { count: 1 } }));
            const text = valueOf(await api.canvas.createText('Loose', place));

            expect(await api.canvas.update(note, { color: 'green' })).toEqual({ ok: true, value: undefined });
            expect(await read(note.id)).toMatchObject({ color: 'green' });

            const copy = valueOf(await api.canvas.duplicate(note));

            expect(await read(copy.id)).toMatchObject({ kind: 'note', title: 'Summary', color: 'green', linkedTo: [] });
            expect((await read(copy.id))!.bounds.x).toBeGreaterThan((await read(note.id))!.bounds.x);
            expect(await api.canvas.update(note, { color: null })).toEqual({ ok: true, value: undefined });
            expect(await read(note.id)).toMatchObject({ color: null });
            // Nothing of a refused patch lands, the title included.
            expect(await codeOf(api.canvas.update(own, { title: 'Red', color: 'red' }))).toBe('refused');
            expect((await read(own.id))?.title).not.toBe('Red');
            expect(await codeOf(api.canvas.update({ id: 'gone' }, { color: 'red' }))).toBe('not-found');
            expect(await codeOf(api.canvas.duplicate(own))).toBe('refused');
            expect(await codeOf(api.canvas.duplicate(REF))).toBe('refused');
            expect(await codeOf(api.canvas.createText('x'.repeat(256 * 1024 + 1), place))).toBe('limit');
            expect(await codeOf(api.canvas.writeNote(note, 'x'.repeat(256 * 1024 + 1)))).toBe('limit');

            valueOf(await api.canvas.link(note, page));

            const next = valueOf(await api.views.create({ kind: 'canvas', name: 'Next' }));

            expect(await codeOf(api.canvas.moveToView([note, text], next))).toBe('refused');
            expect(await on(next)).toEqual([]);
            expect(await api.canvas.moveToView([note, text], next, { dropLines: true })).toEqual({ ok: true, value: undefined });
            expect(await on(next)).toEqual([expect.objectContaining({ id: note.id, view: next, linkedTo: [] })]);
            expect(await read(note.id)).toBeUndefined();
            expect(await read(page.id)).toBeDefined();
            expect(await codeOf(api.canvas.moveToView([note], next))).toBe('refused');
            expect(await codeOf(api.canvas.moveToView([page, note], next))).toBe('refused');
            expect(await codeOf(api.canvas.moveToView([page, { id: 'gone' }], next))).toBe('not-found');
            expect(await codeOf(api.canvas.moveToView([page], { id: 'gone' }))).toBe('no-canvas');
        });

        test('reads the loose texts of a canvas and changes the words, the place and the color of one, in front or not', async () => {
            const { api, canvas } = await open(granted(['canvas.write', 'context.read', 'views.write']));
            const text = valueOf(await api.canvas.createText('Loose', { view: canvas }));
            const read = async (view = canvas) => valueOf(await api.canvas.texts({ view })).find((each) => each.id === text.id);

            expect(await read()).toEqual({ id: text.id, text: 'Loose', color: null, x: expect.any(Number), y: expect.any(Number), view: canvas });
            expect(await api.canvas.updateText(text, { text: 'Later', x: 41, y: 96, color: 'green' })).toEqual({ ok: true, value: undefined });

            const later = { id: text.id, text: 'Later', color: 'green', x: 40, y: 96, view: canvas } as const;

            expect(await read()).toEqual(later);
            // The new canvas is what a window shows now, so the text is on one that is not in front.
            const next = valueOf(await api.views.create({ kind: 'canvas', name: 'Next' }));

            expect(await read()).toEqual(later);
            expect(await api.canvas.updateText(text, { color: null })).toEqual({ ok: true, value: undefined });
            expect(await read()).toEqual({ ...later, color: null });
            expect(valueOf(await api.canvas.texts()).map((each) => each.id)).toContain(text.id);
            expect(await api.canvas.texts({ view: next })).toEqual({ ok: true, value: [] });

            expect(await codeOf(api.canvas.updateText({ id: 'gone' }, { text: 'Hi' }))).toBe('not-found');
            expect(await codeOf(api.canvas.updateText(text, { text: 'x'.repeat(256 * 1024 + 1) }))).toBe('limit');
            expect(await codeOf(api.canvas.texts({ view: { id: 'gone' } }))).toBe('no-canvas');
        });

        test('lines up and frames nodes of one canvas, in front or not, and refuses nodes of two canvases without moving any', async () => {
            const { api, canvas } = await open(granted(['canvas.write', 'context.read', 'views.write']));
            const read = async (id: string) => valueOf(await api.canvas.nodes()).find((node) => node.id === id)!;
            const note = valueOf(await api.canvas.createNote('One', { view: canvas }));
            const page = valueOf(await api.canvas.createBrowser('https://ruimte.app/', { beside: note }));
            const next = valueOf(await api.views.create({ kind: 'canvas', name: 'Next' }));
            const other = valueOf(await api.canvas.createNote('Two', { view: next }));
            const stood = valueOf(await api.canvas.nodes());

            expect(await codeOf(api.canvas.arrange([note, page, other], 'column'))).toBe('refused');
            expect(await codeOf(api.canvas.arrange([note, { id: 'gone' }], 'column'))).toBe('not-found');
            expect(await codeOf(api.canvas.arrange([], 'column'))).toBe('refused');
            expect(await codeOf(api.canvas.group([note, page, other]))).toBe('refused');
            expect(await codeOf(api.canvas.group([note, { id: 'gone' }]))).toBe('not-found');
            expect(valueOf(await api.canvas.nodes())).toEqual(stood);
            expect(await api.canvas.arrange([note, page], 'column')).toEqual({ ok: true, value: undefined });

            const [above, below] = [(await read(note.id)).bounds, (await read(page.id)).bounds];

            expect(below).toMatchObject({ x: above.x, y: above.y + above.height + 40 });

            const group = valueOf(await api.canvas.group([note, page]));

            expect(await read(group.id)).toMatchObject({ kind: 'group', view: canvas });
            expect(await read(note.id)).toMatchObject({ group });
            expect(await read(other.id)).toMatchObject({ group: null, view: next });

            // On the canvas in front, where a group takes along what it holds.
            const near = valueOf(await api.canvas.createNote('Three', { beside: other }));
            const frame = valueOf(await api.canvas.group([near]));
            const before = [(await read(frame.id)).bounds, (await read(near.id)).bounds] as const;

            expect(await api.canvas.arrange([other, frame], 'column')).toEqual({ ok: true, value: undefined });

            const after = [(await read(frame.id)).bounds, (await read(near.id)).bounds] as const;

            expect(after[0].y).toBeGreaterThan(before[0].y);
            expect(after[1].x - after[0].x).toBe(before[1].x - before[0].x);
            expect(after[1].y - after[0].y).toBe(before[1].y - before[0].y);
            expect(await api.canvas.update(frame, { x: after[0].x + 200, y: after[0].y - 40 })).toEqual({ ok: true, value: undefined });
            expect((await read(frame.id)).bounds).toEqual({ ...after[0], x: after[0].x + 200, y: after[0].y - 40 });
            expect((await read(near.id)).bounds).toEqual({ ...after[1], x: after[1].x + 200, y: after[1].y - 40 });
            expect(await codeOf(api.canvas.arrange([frame, near], 'row'))).toBe('refused');
            expect(await codeOf(api.canvas.arrange([{ id: 'gone' }], 'row'))).toBe('not-found');
            expect(await codeOf(api.canvas.group([{ id: 'gone' }]))).toBe('not-found');
        });

        test('makes a view of each kind, lists them, renames, copies and marks one, and refuses what a view does not take', async () => {
            const { api } = await open(granted(['views.write', 'canvas.write', 'context.read']), { files: { 'notes.md': 'Hello', '.git/config': 'x' } });
            const before = valueOf(await api.views.list()).length;
            const made: Project.ViewRef[] = [];
            let noteId = '';
            const views: Project.NewView[] = [
                { kind: 'canvas', name: 'Plan' },
                { kind: 'drawing', name: 'Sketch' },
                { kind: 'diagram', name: 'Flow' },
                { kind: 'subheader', name: 'Later' },
                { kind: 'separator' },
                { kind: 'file', path: 'notes.md' },
                { kind: 'browser', url: 'https://ruimte.app/', name: 'Site' }
            ];

            for (const view of views) {
                made.push(valueOf(await api.views.create(view)));

                if (view.kind === 'canvas') {
                    noteId = valueOf(await api.canvas.createNote('Hi', { view: made[0]!, title: 'Kept' })).id;
                }
            }

            const [plan, , , , separator, file] = made as [
                Project.ViewRef,
                Project.ViewRef,
                Project.ViewRef,
                Project.ViewRef,
                Project.ViewRef,
                Project.ViewRef
            ];
            const listed = async () => valueOf(await api.views.list()).slice(before);

            expect((await listed()).map(({ id, kind }) => ({ id, kind }))).toEqual(views.map(({ kind }, index) => ({ id: made[index]!.id, kind })));
            expect(await api.views.rename(plan, 'Plans')).toEqual({ ok: true, value: undefined });

            const copy = valueOf(await api.views.duplicate(plan));

            expect((await listed()).slice(0, 2)).toEqual([
                { id: plan.id, kind: 'canvas', name: 'Plans', icon: null },
                { id: copy.id, kind: 'canvas', name: 'Plans copy', icon: null }
            ]);

            const copied = valueOf(await api.canvas.nodes({ view: copy }));

            expect(copied).toEqual([expect.objectContaining({ kind: 'note', title: 'Kept', view: copy })]);
            expect(copied[0]!.id).not.toBe(noteId);
            // A separator has no name, whichever side made it.
            expect((await listed()).find((view) => view.id === separator.id)).toEqual({ id: separator.id, kind: 'separator', name: '', icon: null });
            expect(await api.views.setIcon(plan, 'rocket')).toEqual({ ok: true, value: undefined });
            expect((await listed())[0]).toEqual({ id: plan.id, kind: 'canvas', name: 'Plans', icon: 'rocket' });
            expect(await api.views.setIcon(plan, null)).toEqual({ ok: true, value: undefined });
            expect((await listed())[0]).toMatchObject({ icon: null });
            expect(await codeOf(api.views.setIcon(plan, 'no-such-icon'))).toBe('refused');
            expect(await codeOf(api.views.setIcon(separator, 'rocket'))).toBe('refused');
            expect(await codeOf(api.views.duplicate(file))).toBe('refused');
            expect(await codeOf(api.views.create({ kind: 'file', path: '.git/config' }))).toBe('refused');
            expect(await codeOf(api.views.create({ kind: 'file', path: '../notes.md' }))).toBe('outside-project');
            expect(await codeOf(api.views.create({ kind: 'file', path: 'gone.md' }))).toBe('not-found');

            for (const answer of [api.views.rename({ id: 'gone' }, 'New'), api.views.duplicate({ id: 'gone' }), api.views.setIcon({ id: 'gone' }, null)]) {
                expect(await codeOf(answer)).toBe('not-found');
            }
        });

        test('draws in a drawing on top of the rev it read, all of an edit or none', async () => {
            const { api, canvas } = await open(granted(['views.write', 'canvas.write', 'context.read']));
            const drawing = valueOf(await api.views.create({ kind: 'drawing', name: 'Sketch' }));
            const box = { kind: 'rect', x: 0, y: 0, w: 100, h: 60 } as const;

            expect(await api.drawings.read(drawing)).toEqual({ ok: true, value: { rev: 0, elements: [] } });

            const first = valueOf(await api.drawings.edit(drawing, { rev: 0, add: [box, { kind: 'text', x: 8, y: 8, w: 80, h: 24, text: 'Machine' }] }));
            const [rect, label] = first.added as [string, string];

            expect(first).toEqual({ rev: 1, added: [expect.any(String), expect.any(String)] });

            const read = valueOf(await api.drawings.read(drawing));

            expect(read).toMatchObject({
                rev: 1,
                elements: [
                    { ...box, id: rect, stroke: 'ink', strokeWidth: 2 },
                    { id: label, kind: 'text', text: 'Machine' }
                ]
            });
            // What Ruimte keeps for its own drawing of an element is no part of the API.
            expect(read.elements.flatMap((element) => Object.keys(element)).filter((key) => key === 'seed' || key === 'sized')).toEqual([]);
            expect(await api.drawings.edit(drawing, { rev: 1, update: [{ id: rect, x: 40 }], remove: [label] })).toEqual({
                ok: true,
                value: { rev: 2, added: [] }
            });
            expect(await codeOf(api.drawings.edit(drawing, { rev: 1, update: [{ id: rect, x: 80 }] }))).toBe('conflict');
            expect(await codeOf(api.drawings.edit(drawing, { rev: 2, add: [box], update: [{ id: rect, text: 'No text' }] }))).toBe('refused');
            expect(await codeOf(api.drawings.edit(drawing, { rev: 2, add: Array.from({ length: 201 }, () => box) }))).toBe('limit');
            expect(await api.drawings.read(drawing)).toMatchObject({ ok: true, value: { rev: 2, elements: [{ id: rect, x: 40 }] } });
            expect(await codeOf(api.drawings.read(canvas))).toBe('not-found');
            expect(await codeOf(api.drawings.edit(canvas, { rev: 0, add: [box] }))).toBe('not-found');
        });

        test('replaces a diagram at the rev it read, and refuses one that does not hold together', async () => {
            const { api, canvas } = await open(granted(['views.write', 'canvas.write', 'context.read']));
            const diagram = valueOf(await api.views.create({ kind: 'diagram', name: 'Flow' }));
            const flow: Project.Diagram = {
                rev: 0,
                title: 'Flow',
                direction: 'down',
                nodes: [
                    { id: 'client', label: 'Client', tone: 'accent' },
                    { id: 'machine', label: 'Machine', sub: 'Bun', shape: 'round' }
                ],
                groups: [{ id: 'here', label: 'This computer', wraps: ['client', 'machine'] }],
                edges: [{ from: 'client', to: 'machine', label: 'asks' }]
            };

            expect(await api.diagrams.read(diagram)).toMatchObject({ ok: true, value: { rev: 0, nodes: [], groups: [], edges: [] } });
            expect(await api.diagrams.write(diagram, flow)).toEqual({ ok: true, value: { rev: 1 } });
            expect(await api.diagrams.read(diagram)).toEqual({ ok: true, value: { ...flow, rev: 1 } });
            expect(await codeOf(api.diagrams.write(diagram, flow))).toBe('conflict');
            expect(await codeOf(api.diagrams.write(diagram, { ...flow, rev: 1, edges: [{ from: 'client', to: 'gone' }] }))).toBe('refused');

            const many = Array.from({ length: 101 }, (_, index) => ({ id: `node-${index}`, label: 'One' }));

            expect(await codeOf(api.diagrams.write(diagram, { ...flow, rev: 1, nodes: many, groups: [], edges: [] }))).toBe('limit');
            expect(await api.diagrams.read(diagram)).toMatchObject({ ok: true, value: { rev: 1 } });
            expect(await codeOf(api.diagrams.read(canvas))).toBe('not-found');
            expect(await codeOf(api.diagrams.write(canvas, flow))).toBe('not-found');
        });

        test('searches the chats of a project and reads what a turn changed and the plans of a chat', async () => {
            const { api } = await open(granted(['chats.read']));
            const { items: _items, summary: _summary, status: _status, ...summary } = HOLDS.plan;

            expect(await api.chats.search('hello')).toEqual({ ok: true, value: HOLDS.found });
            expect(await api.chats.turnDiff(REF, TURN)).toEqual({ ok: true, value: HOLDS.turnDiff });
            expect(await api.plans.list(REF)).toEqual({ ok: true, value: [summary] });
            expect(await api.plans.read(REF)).toEqual({ ok: true, value: HOLDS.plan });
        });

        test('reads what runs in the project, what the CLIs of the machine used and which ones it has', async () => {
            const { api } = await open(granted(['processes.read', 'usage.read']));

            expect(await api.processes.list({ limit: 1 })).toEqual({ ok: true, value: HOLDS.processes });
            expect(await api.processes.alerts()).toEqual({ ok: true, value: HOLDS.alerts });
            expect(await api.usage.summary({ from: '2026-12-01', to: '2026-12-02' })).toEqual({ ok: true, value: HOLDS.usage });
            expect(await api.usage.limits()).toEqual({ ok: true, value: HOLDS.limits });
            expect(await api.providers.list()).toEqual({ ok: true, value: HOLDS.providers });
        });

        test('forks, sums up and configures a chat that is idle, and stops and takes back only what it started and sent itself', async () => {
            const { api, canvas } = await open(granted(['chats.send', 'chats.control', 'agents.start']));

            expect(await api.chats.configure(REF, { model: 'sonnet', effort: 'high' })).toEqual({ ok: true, value: undefined });
            expect(await api.chats.compact(REF)).toEqual({ ok: true, value: undefined });
            expect(await api.chats.fork(REF, { after: TURN })).toEqual({ ok: true, value: HOLDS.fork });
            expect(await api.chats.summarize(REF)).toEqual({ ok: true, value: HOLDS.summarized });

            const { turn } = valueOf(await api.chats.send(REF, 'Go on'));

            expect(await codeOf(api.chats.unqueue(REF, { id: 'turn-9' }))).toBe('refused');
            expect(await api.chats.unqueue(REF, turn)).toEqual({ ok: true, value: true });
            expect(await codeOf(api.chats.stop(REF))).toBe('refused');

            // A chat it started works, so nothing about it changes until its turn ended.
            const own = valueOf(await api.agents.start({ prompt: 'Hi', view: canvas }));

            expect(await codeOf(api.chats.configure(own, { model: 'sonnet' }))).toBe('refused');
            expect(await codeOf(api.chats.compact(own))).toBe('refused');
            expect(await codeOf(api.chats.summarize(own))).toBe('refused');
            expect(await api.chats.fork(own)).toEqual({ ok: true, value: HOLDS.fork });
            expect(await api.chats.stop(own)).toEqual({ ok: true, value: true });
        });

        test('starts a chat on the model and in the worktree it names, and makes neither chat nor worktree for what it may not or cannot', async () => {
            const { api, canvas } = await open(granted(['agents.start', 'worktrees.write', 'agents.status']));
            const options = { prompt: 'Hi', title: 'Fix it', view: canvas };
            const agents = async () => valueOf(await api.agents.list()).length;

            const before = await agents();

            expect(await codeOf(api.agents.start({ ...options, provider: 'claude', model: 'gpt-none', worktree: true }))).toBe('not-found');
            expect(await agents()).toBe(before);

            const made = valueOf(await api.agents.start({ ...options, provider: 'claude', model: 'sonnet', effort: 'high', worktree: true }));

            expect(made.worktree).toEqual({ branch: expect.any(String), repository: '.', absolutePath: expect.any(String), created: true });

            const { branch, absolutePath } = made.worktree!;
            const joined = valueOf(await api.agents.start({ ...options, worktree: { branch } }));

            expect(joined.worktree).toEqual({ branch, repository: '.', absolutePath, created: false });
            expect(joined.id).not.toBe(made.id);
            expect(await agents()).toBe(before + 2);

            // Last, since the calls of a test host speak for the one opened last.
            const plain = await open(granted(['agents.start']));

            expect(await plain.api.agents.start({ ...options, worktree: true })).toEqual({
                ok: false,
                error: { code: 'permission-denied', message: `${plain.name} did not ask for the permission worktrees.write in its manifest` }
            });
            expect(valueOf(await plain.api.agents.start({ ...options, view: plain.canvas })).worktree).toBeNull();
        });

        test('throws for a place of a chat that cannot be, whoever wrote it past the types', async () => {
            const { api, canvas } = await open(granted(['agents.start', 'worktrees.write']));
            const places: object[] = [
                { folder: '/work/other', hidden: true },
                { folder: '/work/other', view: canvas },
                { hidden: true, beside: REF },
                { folder: '/work/other', worktree: true }
            ];

            for (const place of places) {
                await expect(api.agents.start(place as Project.AgentStartOptions)).rejects.toThrow('agents.start');
            }
        });

        test('sends a chat no command of its CLI, and does send a text that starts with a path', async () => {
            const { api } = await open(granted(['chats.send']));

            for (const text of ['/clear', '  /model opus', '/compact\nkeep the plan']) {
                expect({ text, code: await codeOf(api.chats.send(REF, text)) }).toEqual({ text, code: 'refused' });
            }

            for (const text of ['/src/app.ts is broken', 'Run /clear', '/ is the root']) {
                expect({ text, code: await codeOf(api.chats.send(REF, text)) }).toEqual({ text, code: null });
            }
        });

        test('hears each event the machine tells only with its permission', async () => {
            const refused = await open({});
            const allowed = await open(granted(Object.values(EXTENSION_PROJECT_EVENTS).map((event) => event[refused.side])));

            for (const world of [allowed, refused]) {
                await world.follow(world.events);

                for (const name of world.events) {
                    await world.tell(name, EVENTS[name]);
                }
            }

            // A test server has a project open from the start, which it tells of too.
            const { project: opened } = EVENTS['project.opened'];
            const heard = (await allowed.heard()).filter(
                ({ name, payload }) => name !== 'project.opened' || (payload as { project: { id: string } }).project.id === opened.id
            );

            expect(heard).toEqual(allowed.events.map((name) => ({ name, payload: expect.objectContaining(EVENTS[name]) })));
            expect(await refused.heard()).toEqual([]);
        });
    });
}

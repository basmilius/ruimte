/*
 * Where the contract suite holds each row of the extension API's inventory (`@ruimte/contracts/extension-inventory`):
 * the scenario that uses it, the one that refuses it without its permission and the one that stops it. A row the suite
 * does not hold yet is a known gap with its reason. `bun run check` fails for a row in neither list, so a call the API
 * gains lands with its scenario.
 */
import { EXTENSION_SLOT_NAMES } from '@ruimte/contracts/extension-client';
import type { ExtensionApiCoverage, ExtensionApiRow } from '@ruimte/contracts/extension-inventory';
import {
    EXTENSION_PROJECT_CALL_NAMES,
    EXTENSION_PROJECT_CALLS,
    EXTENSION_PROJECT_EVENTS,
    extensionCallAction,
    type ExtensionProjectCall
} from '@ruimte/contracts/extension-project-calls';

const REFUSES = 'refuses a call only a client has without its permission, before anything else, in the words of Ruimte';
const SLOT = 'tells a slot what is true at its place, and hands the same to run';
const NOTE = 'writes a note beside a node and links the two, with value undefined for a link';
const EVENT = 'hands a client event to what listens, until it stops';
const SERVER_EVENT = 'hears what server/ says outside a component, until it stops';
const SHOWN = 'hands the chat a person opens under Needs you to what listens, until it stops';
const NODE = 'makes a node of its own with the size and data its definition starts with';
const OTHER_KIND = 'reads nothing of another kind: a chat with terminals.read, a terminal with chats.read';
const STARTS = 'starts an agent as a node on the canvas in front, and as a view of its own with no canvas there';
const OTHER_WINDOW = "shows what another window wrote to this computer's storage and to a setting";
const NEW_CANVAS = 'opens a canvas it makes, so the note it makes next lands there';
const REMOVES_VIEW = 'removes a view only once the person said yes, and tells what listens';
const NEW_NOTE = 'makes a note the size and title of a note, centered beside its node on the grid, and selects it';
const ON_SCREEN = 'reads what is on screen of the canvas, and whether a node is in view';
const KEYBOARD = 'hands the keyboard to a view it names, and refuses a canvas overlay in a space it does not know';
const BESIDE = 'tells a widget beside a view of its own which view it is, and where the composer lies';
const COMPUTER = 'keeps a value on this computer outside a component, which useStorage reads and a watch hears change';
const MACHINE_STORE = 'keeps a value on the machine and for the project outside a component, which useStorage reads and a watch hears change';
const WATCH = 'tells a watch of a folder that a file under it changed, until it stops';
const IN_FRONT = 'says nothing when it opens the view in front, and shows no failure for an action a person stopped';
const HEARS = 'hears a machine event only with its permission, and says why not in the log';
const DEAF = 'hears no more of an event once it stops following it';
const LOADS = 'goes on after its own code prints, also what reads as a message, and keeps what its module stored after an await';
const SENDS = 'sends a chat at most 20 messages an hour, each with the turn it starts';
const NOT_ASKED = 'refuses what the manifest does not ask for, in the words of the machine';
const NOTIFIES = 'sends a notification about a view, a node or a panel or the project alone, ten an hour whatever its process does';
const STREAMS = 'reads the answer of an agent in pieces, ends with why it failed, and stops the CLI once nobody reads on';
const CHAT = 'starts a chat a person sees with agents.start, and none without it';
const TOOL = 'answers an agent through its tool with tools.provide, and throws for one without it';
const ASKS = 'asks an agent and lists the chats, each only with its permission';
const EMITS = 'says an event without a payload as one a client hears with none, and one typed once';
const LISTS_PROJECTS = 'lists the projects of the machine with projects.read, and none without it';
const OWN_NODES = 'reads its own nodes of a project with no window open, and changes one only with canvas.write';
const RELOADS = 'asks server/ again for what .use() kept after reload, an event it reloads on, and the connection coming back';
const SECRET = 'keeps a secret apart from what it stores, and writes what it logs';
const UNWRAPS = 'unwraps an answer to its value, and a refusal to a throw that keeps its code';
const OWN_TERMINAL = 'opens a terminal on the canvas in front, and types into and stops only a terminal it opened itself';
const STOPS_TERMINAL = 'stops a terminal it opened itself, once, and none a person opened';
const PROFILE = 'opens a terminal with its profile, and types only into a terminal it opened itself';
const EACH_TERMINAL = 'opens, types into and reads a terminal each only with its permission';
const RENDERS = 'prints HTML and a component of its own to PDF, in the theme and on the page asked for';
const DRAWS_FILE = 'draws a file of the project in a component of its own, in one side of the theme, and renders that to PDF';
const PRINTS = 'prints through the system dialog and answers once, as printed or as false for a dialog the person closed';
const COPIES = 'copies text, and every format of a rich copy as one entry';
const SAVES = 'saves bytes where the person points the dialog, and picks a file back as it was';
const NO_FILE_RENDER = 'asks files.read to render a file, before anything else, and keeps the file inside the project';
const NO_RENDER = 'asks context.read for a node or a view, and answers which kinds and formats it renders';
const BUSY = 'keeps one toast from the start of busy work to its first outcome';
const DEFINES = 'defines a terminal profile only when its manifest asks for it and lists it';
const SAVES_LAUNCH = 'adds a launch and changes one through the machine, which is handed what the call gave';
const LISTS_LAUNCHES = 'lists its launches for the machine to start, and tells when they change until it is asked to stop';
const DEFINES_SOURCES = 'defines a launch source and a problem source only when its manifest asks for each and lists it';
const REPORTS = 'reports the problems of a source file by file, replaces what it said of a file and takes it all back';
const NO_REPORT = 'reports no problem without its permission, outside the project or past what the machine holds of one file';
const FILES = 'reads and lists the files of a project, and hears a file change until it stops following it';
const NO_FILES = 'reads, lists and follows no file without files.read, none outside the project and none in .git or .ruimte';
const CHANGED_PATHS = 'hears which files changed under a folder it follows';
const WRITES = 'writes text and bytes into a project, and refuses a write over a file that changed since it was read';
const FINDS = 'finds the files of a project by glob and end, under a folder and up to a limit';
const NO_WRITES = 'writes and finds no file without its permission, and writes none outside the project or in .git or .ruimte';
const FOLLOWS = 'hears a launch change and a project open and close in a shape of its own, each only with its permission';
const PROJECT_SETTING = "puts a section in a project's settings, also as an extension a person installed, whose field a surface reads for the project in front";
const NO_PROJECT_SETTING = "puts no section in a project's settings without projectSettings.provide and the section listed";
const CHOSEN = "reads what a person chose in a project's settings, also as an extension a person installed";
const EVERY_SLOT = 'tells an action in every slot what is true at its place, and hands the same to run';
const CANVAS_WRITES =
    'changes the canvas in front with canvas.write and a view with views.write, and tells what listens of each node and view it adds, changes and removes';
const THROUGH_MACHINE = 'asks an agent once, lists the chats of the machine and sends one a message, each through the machine';
const SURFACE = 'reads the machine, the theme, the nodes, a chat and its words in a surface, and hears an event there and what server/ says';
const AGENTS_AND_LIMITS = 'reads the agents of the canvas in front and the plan windows of the machine with their permission';
const HOOK_REFUSED = 'fails a surface that calls a hook without its permission, in the words of Ruimte';
const FOLLOWS_AGENTS = 'hears agent.status only with agents.status, and a module without it still loads';
const SELECTS = 'reads what a person selected in the editor they were in last, until it closes, and nothing of a file it could not read';
const OPENS = 'opens an address outside Ruimte, and the settings';
const ADDS_SERVER = 'adds a language server under its name, and changes the one it added before';
const SCHEDULES = 'sets a task on a clock of its own only with clock, and at least 10 seconds apart';
const REGISTERS = 'registers each surface, source and command where Ruimte keeps it, by the id it was given';
const ASKS_PERSON = 'asks a person through the dialogs of Ruimte and an overlay of its own, and tells them what it did';

// The scenarios of `project.ts`, which run on both sides.
const EVERY_REFUSAL = 'refuses every call of a project without its permission, before anything else';
const MACHINE = 'answers each call that is an action of the machine with what the machine answered, in the shape its type promises';
const READS_PROJECT = 'reads the repository and the databases of a project';
const CHANGES_REPOSITORY = 'stages, commits, branches and fetches in a repository, and makes a worktree of it';
const OWN_FILES = 'lists, finds, reads and writes the files of a project by paths from its folder, and writes over nothing that changed';
const MOVES = 'searches the files of a project, makes a folder, and moves a file and removes it';
const NODES = 'puts nodes on a canvas it names, reads them back and changes only what is there';
const CONTEXT = 'reads the nodes it names and those on the view it names, each once, and nothing when it names neither';
const COPIES_AND_MOVES = 'writes text on a canvas, colors and copies a node and moves nodes to another canvas, and cuts no line without being told';
const TEXTS = 'reads the loose texts of a canvas and changes the words, the place and the color of one, in front or not';
const TOGETHER = 'lines up and frames nodes of one canvas, in front or not, and refuses nodes of two canvases without moving any';
const VIEWS = 'makes a view of each kind, lists them, renames, copies and marks one, and refuses what a view does not take';
const DRAWS = 'draws in a drawing on top of the rev it read, all of an edit or none';
const DIAGRAMS = 'replaces a diagram at the rev it read, and refuses one that does not hold together';
const RUNS_AND_USED = 'reads what runs in the project, what the CLIs of the machine used and which ones it has';
const READS_CHATS = 'searches the chats of a project and reads what a turn changed and the plans of a chat';
const STEERS = 'forks, sums up and configures a chat that is idle, and stops and takes back only what it started and sent itself';
const PROJECT_EVENTS = 'hears each event the machine tells only with its permission';
const LISTS_AGENTS = 'lists every agent of the project with what it does now, and no terminal without one';
const RUNS_COMMAND = 'runs a command in a terminal of its own, hears it end with its exit code, and takes away only that terminal';
const LEAVES = 'hears of the project that is open already, and the window leaving it and going to one';
const MACHINE_SETTING = 'reads and follows what a person chose for this machine, apart from what the extension stores under the same key';
const OWN_KEYS = 'lists its own keys and hears one change until it stops, and no key of a project or a setting among them';

/* The scenario of `project.ts` that uses a call; undefined for one each side holds in a scenario of its own. */
function sharedScenario(call: ExtensionProjectCall): string | undefined {
    if (extensionCallAction(call, []) !== null) {
        return MACHINE;
    }

    if (EXTENSION_PROJECT_CALLS[call] === 'git.write' || call === 'worktrees.create') {
        return CHANGES_REPOSITORY;
    }

    if (call === 'files.search' || call === 'files.createFolder' || call === 'files.rename' || call === 'files.remove') {
        return MOVES;
    }

    if (call.startsWith('git.') || call.startsWith('database.')) {
        return READS_PROJECT;
    }

    if (call.startsWith('processes.') || call.startsWith('usage.') || call === 'providers.list') {
        return RUNS_AND_USED;
    }

    if (call.startsWith('views.')) {
        return VIEWS;
    }

    if (call.startsWith('drawings.')) {
        return DRAWS;
    }

    if (call.startsWith('diagrams.')) {
        return DIAGRAMS;
    }

    if (call === 'canvas.createText' || call === 'canvas.duplicate' || call === 'canvas.moveToView') {
        return COPIES_AND_MOVES;
    }

    if (call === 'canvas.texts' || call === 'canvas.updateText') {
        return TEXTS;
    }

    if (call === 'canvas.arrange' || call === 'canvas.group') {
        return TOGETHER;
    }

    if (EXTENSION_PROJECT_CALLS[call] === 'chats.control') {
        return STEERS;
    }

    if (call === 'chats.search' || call === 'chats.turnDiff' || call.startsWith('plans.')) {
        return READS_CHATS;
    }

    if (call === 'context.read') {
        return CONTEXT;
    }

    if (call === 'agents.list') {
        return LISTS_AGENTS;
    }

    if (call === 'terminals.close') {
        return RUNS_COMMAND;
    }

    return call.startsWith('canvas.') ? NODES : undefined;
}

function projectRows(side: 'client' | 'server'): [string, ExtensionApiCoverage][] {
    const calls = EXTENSION_PROJECT_CALL_NAMES.flatMap((call): [string, ExtensionApiCoverage][] => {
        const scenario = sharedScenario(call);
        const refusal = EXTENSION_PROJECT_CALLS[call] === null ? {} : { refusal: EVERY_REFUSAL };

        return scenario === undefined ? [] : [[`${side}/call/${call}`, { scenario, ...refusal }]];
    });
    const events = Object.keys(EXTENSION_PROJECT_EVENTS).map((event): [string, ExtensionApiCoverage] => [
        `${side}/event/${event}`,
        { scenario: PROJECT_EVENTS, refusal: PROJECT_EVENTS }
    ]);

    return [...calls, ...events];
}

/* Rows one scenario holds for every member of its kind: it walks the table of that kind and fails for a member it lacks. */
const GENERATED: Readonly<Partial<Record<ExtensionApiRow, ExtensionApiCoverage>>> = {
    ...Object.fromEntries(EXTENSION_SLOT_NAMES.map((slot) => [`client/slot/${slot}`, { scenario: EVERY_SLOT }])),
    ...Object.fromEntries((['client', 'server'] as const).flatMap((side) => projectRows(side))),
    ...Object.fromEntries(
        [
            'definePanel',
            'defineSidebarCard',
            'defineFileViewer',
            'defineDiffViewer',
            'defineMarkdownBlock',
            'defineToolResult',
            'definePaletteSource',
            'defineCommand',
            'defineTemplate',
            'defineVoiceAction',
            'defineMenu',
            'defineWidget'
        ].map((define) => [`client/provider/${define}`, { scenario: REGISTERS }])
    ),
    ...Object.fromEntries(
        ['canvas.createBrowser', 'canvas.createFile', 'canvas.unlink', 'canvas.update', 'canvas.writeNote', 'views.rename'].map((call) => [
            `client/call/${call}`,
            { scenario: CANVAS_WRITES, refusal: REFUSES }
        ])
    ),
    ...Object.fromEntries(['agents.run', 'chats.list', 'chats.send'].map((call) => [`client/call/${call}`, { scenario: THROUGH_MACHINE, refusal: REFUSES }])),
    ...Object.fromEntries(
        ['useEvent', 'useLocale', 'useMachine', 'useNodes', 'useServerEvent', 'useTheme'].map((hook) => [`client/hook/${hook}`, { scenario: SURFACE }])
    ),
    ...Object.fromEntries(
        ['node.added', 'node.changed', 'node.removed', 'view.added', 'view.changed', 'view.removed'].map((event) => [
            `client/event/${event}`,
            { scenario: CANVAS_WRITES }
        ])
    ),
    ...Object.fromEntries(['project.opened', 'project.closed'].map((event) => [`client/event/${event}`, { scenario: LEAVES }])),
    ...Object.fromEntries(['confirm', 'prompt', 'pick', 'notify'].map((call) => [`client/call/host.${call}`, { scenario: ASKS_PERSON }]))
};

export const EXTENSION_API_SCENARIOS: Readonly<Partial<Record<ExtensionApiRow, ExtensionApiCoverage>>> = {
    ...GENERATED,
    'client/call/canvas.select': { scenario: CANVAS_WRITES },
    'client/hook/useAgents': { scenario: AGENTS_AND_LIMITS, refusal: HOOK_REFUSED },
    'client/hook/useUsageLimits': { scenario: AGENTS_AND_LIMITS, refusal: HOOK_REFUSED },
    'client/hook/useAgent': {
        scenario: 'reads the agent of a chat and of a terminal its CLI runs in, and none of a plain terminal',
        refusal: HOOK_REFUSED
    },
    'client/hook/useSubagents': { scenario: 'reads the sub-agents a chat has at work, with the node of a task it gave', refusal: HOOK_REFUSED },
    'client/hook/useChat': { scenario: SURFACE, refusal: HOOK_REFUSED },
    ...Object.fromEntries(
        ['files.find', 'files.list', 'files.readBytes', 'files.readText', 'files.write', 'files.writeBytes'].map((call) => [
            `client/call/${call}`,
            { scenario: OWN_FILES, refusal: EVERY_REFUSAL }
        ])
    ),
    'client/call/git.openDiff': { scenario: 'opens the diff of a file without a permission, and refuses what git.diff refuses' },
    'client/call/files.open': { scenario: 'opens a file of the project, at a place when it names one, and none outside the project folder' },
    'client/call/artifacts.open': { scenario: 'opens something of Output, and answers not-found for what is not in that of the project' },
    'client/call/currentProject': { scenario: 'knows the project in front outside a component, and none on the start screen' },
    'client/call/inProject': { scenario: 'holds the calls of inProject to that project, and reaches no other once it is no longer in front' },
    'client/call/canvas.reveal': { scenario: 'goes to a node it reveals, on the canvas in front or on another one' },
    'client/call/host.openSettings': { scenario: OPENS },
    'client/call/host.openUrl': { scenario: OPENS },
    'client/call/host.pickFolder': { scenario: 'picks the folder the person picks, none when they cancel, and none where no dialog can' },
    'client/provider/defineFileIcon': { scenario: 'gives the files of an extension an icon of its pack, whatever the case of the name' },
    'client/provider/defineOverlay': { scenario: ASKS_PERSON },
    'client/call/agents.start': { scenario: STARTS, refusal: REFUSES },
    'client/call/agents.stream': { scenario: 'ends a stream that fails after some pieces with that failure', refusal: REFUSES },
    'client/call/canvas.createNode': { scenario: NODE, refusal: REFUSES },
    'client/call/canvas.createNote': { scenario: NOTE, refusal: REFUSES },
    'client/call/canvas.group': {
        scenario: 'groups nodes in the frame a person would draw, and selects the group',
        refusal: REFUSES
    },
    'client/call/canvas.link': { scenario: NOTE, refusal: REFUSES },
    'client/call/canvas.remove': { scenario: 'removes only what is on the canvas in front, and leaves nothing selected', refusal: REFUSES },
    'client/call/chats.inspect': {
        scenario: 'reads what a chat runs on and that something waits in it through the machine, which is handed the chat it named',
        refusal: REFUSES
    },
    'client/call/chats.read': { scenario: 'reads a chat it started in a view of its own', refusal: REFUSES },
    'client/call/files.watch': { scenario: WATCH, refusal: REFUSES, cleanup: WATCH },
    'client/call/launches.create': { scenario: SAVES_LAUNCH, refusal: REFUSES },
    'client/call/launches.edit': { scenario: SAVES_LAUNCH, refusal: REFUSES },
    'client/call/getServer': { scenario: 'calls server/ outside a component with getServer, answering as useServer does' },
    'client/call/nodeColorValue': { scenario: 'reads a node a collapsed group hides as hidden, and its color by its accent and as it is drawn' },
    'client/event/view.opened': { scenario: IN_FRONT },
    'client/call/onEvent': { scenario: EVENT, cleanup: EVENT },
    'client/call/onServerEvent': { scenario: SERVER_EVENT, cleanup: SERVER_EVENT },
    'client/call/agents.onShow': { scenario: SHOWN, cleanup: SHOWN },
    'client/call/FileDocument': { scenario: DRAWS_FILE, refusal: NO_FILE_RENDER },
    'client/call/Markdown': { scenario: 'draws markdown out of a string, without a permission' },
    'client/call/host.busy': { scenario: BUSY },
    'client/call/host.copy': { scenario: COPIES },
    'client/call/host.pickFile': { scenario: SAVES },
    'client/call/host.print': { scenario: PRINTS },
    'client/call/host.render': { scenario: RENDERS, refusal: NO_RENDER },
    'client/call/host.saveFile': { scenario: SAVES },
    'client/call/storage.computer.delete': { scenario: COMPUTER },
    'client/call/storage.computer.get': { scenario: COMPUTER },
    'client/call/storage.computer.keys': { scenario: COMPUTER },
    'client/call/storage.computer.set': { scenario: COMPUTER },
    'client/call/storage.computer.watch': { scenario: COMPUTER, cleanup: COMPUTER },
    'client/call/storage.machine.delete': { scenario: MACHINE_STORE },
    'client/call/storage.machine.get': { scenario: MACHINE_STORE },
    'client/call/storage.machine.keys': { scenario: MACHINE_STORE },
    'client/call/storage.machine.set': { scenario: MACHINE_STORE },
    'client/call/storage.machine.watch': { scenario: MACHINE_STORE, cleanup: MACHINE_STORE },
    'client/call/storage.project.delete': { scenario: MACHINE_STORE },
    'client/call/storage.project.get': { scenario: MACHINE_STORE },
    'client/call/storage.project.keys': { scenario: MACHINE_STORE },
    'client/call/storage.project.set': { scenario: MACHINE_STORE },
    'client/call/storage.project.watch': { scenario: MACHINE_STORE, cleanup: MACHINE_STORE },
    'client/call/unwrap': { scenario: UNWRAPS },
    'client/call/terminals.open': { scenario: OWN_TERMINAL, refusal: REFUSES },
    'client/call/terminals.read': { scenario: OTHER_KIND, refusal: REFUSES },
    'client/call/terminals.write': { scenario: OWN_TERMINAL, refusal: REFUSES },
    'client/call/terminals.stop': { scenario: OWN_TERMINAL, refusal: REFUSES },
    'client/call/views.create': { scenario: NEW_CANVAS, refusal: REFUSES },
    'client/call/views.focus': { scenario: KEYBOARD },
    'client/call/views.open': { scenario: IN_FRONT },
    'client/call/views.remove': { scenario: REMOVES_VIEW, refusal: REFUSES },
    'client/event/selection.changed': { scenario: EVENT },
    'client/event/agent.status': { scenario: FOLLOWS_AGENTS, refusal: FOLLOWS_AGENTS },
    'client/hook/useActiveView': { scenario: NEW_CANVAS },
    'client/hook/useCanvasView': { scenario: ON_SCREEN },
    'client/hook/useInView': { scenario: ON_SCREEN },
    'client/hook/useNode': { scenario: NODE },
    'client/hook/useNodeData': { scenario: NODE },
    'client/hook/useProject': { scenario: PROJECT_SETTING },
    'client/hook/useProjectSetting': { scenario: PROJECT_SETTING },
    'client/hook/useProviders': { scenario: 'lists the agents the machine can start' },
    'client/hook/useSelection': { scenario: NEW_NOTE },
    'client/hook/useServer': { scenario: RELOADS },
    'client/call/serverEvents': { scenario: RELOADS },
    'client/call/onDispose': { scenario: 'runs what it set to run once the window lets go of it, and keeps a throw of one from the next' },
    'client/hook/useEditorSelection': { scenario: SELECTS, refusal: HOOK_REFUSED },
    'client/hook/useSetting': { scenario: OTHER_WINDOW },
    'client/hook/useStorage': { scenario: 'keeps storage per scope, and reads it back in another surface' },
    'client/hook/useViews': { scenario: 'keeps a view of its own as a view of a kind Ruimte does not know, as useViews reads it' },
    'client/provider/defineAction': { scenario: SLOT },
    'client/provider/defineCanvasOverlay': { scenario: KEYBOARD },
    'client/provider/defineExtensionSettings': {
        scenario: 'gives the settings page of an extension tabs of fields and of its own component, and refuses tabs that do not hold together'
    },
    'client/provider/defineEditorDecoration': {
        scenario: 'marks lines in the margin of an open file, told only which file, and is asked again after it says they changed until the editor goes',
        refusal: 'marks nothing in the margin without editorDecorations.provide and the decoration listed',
        cleanup: 'marks lines in the margin of an open file, told only which file, and is asked again after it says they changed until the editor goes'
    },
    'client/provider/defineLanguage': {
        scenario: 'covers the files of a language of its own by extension and by name, and refuses a grammar outside its pack',
        refusal: 'covers no file with a language without languages.provide and the language listed'
    },
    'client/provider/defineNode': { scenario: NODE },
    'client/provider/defineProjectSettings': { scenario: PROJECT_SETTING, refusal: NO_PROJECT_SETTING },
    'client/provider/defineView': { scenario: 'keeps a view of its own as a view of a kind Ruimte does not know, as useViews reads it' },
    'client/slot/nodeHeader': { scenario: SLOT },
    'client/slot/selectionBar': { scenario: SLOT },
    'client/slot/viewAccessory': { scenario: BESIDE },
    'client/slot/viewToolbar': { scenario: SLOT },
    'manifest/contribution/api': { scenario: 'does not load with a version of the API this Ruimte does not have' },
    'manifest/contribution/id': { scenario: NOT_ASKED },
    'manifest/contribution/name': { scenario: REFUSES },
    'manifest/contribution/permissions': { scenario: REFUSES },
    'manifest/contribution/proposed': { scenario: 'does not load with a proposed part as an extension a person installed' },
    'manifest/contribution/provides': { scenario: DEFINES },
    'server/call/agents.run': { scenario: ASKS, refusal: ASKS },
    'server/call/agents.stream': { scenario: STREAMS, refusal: STREAMS },
    'server/call/notifications.send': { scenario: NOTIFIES, refusal: NOTIFIES },
    'server/call/agents.start': { scenario: CHAT, refusal: CHAT },
    'server/call/chats.list': { scenario: ASKS, refusal: ASKS },
    'server/call/chats.read': { scenario: ASKS, refusal: ASKS },
    'server/call/canvas.update': { scenario: OWN_NODES, refusal: OWN_NODES },
    'server/call/inProject': { scenario: OWN_NODES },
    'server/call/projects.list': { scenario: LISTS_PROJECTS, refusal: LISTS_PROJECTS },
    'server/call/callerProject': {
        scenario: 'knows which project called by the word of the machine, also after an await, and none with nothing in front'
    },
    'server/call/onDispose': {
        scenario: 'runs what it set to run once Ruimte stops its process, where a last write lands and any other call is too late'
    },
    'server/call/settings.get': { scenario: MACHINE_SETTING },
    'server/call/settings.watch': { scenario: MACHINE_SETTING, cleanup: MACHINE_SETTING },
    'server/call/chats.send': { scenario: SENDS, refusal: NOT_ASKED },
    'server/call/emit': { scenario: EMITS },
    'server/call/serverEvents': { scenario: EMITS },
    'server/call/files.find': { scenario: FINDS, refusal: NO_WRITES },
    'server/call/files.list': { scenario: FILES, refusal: NO_FILES },
    'server/call/files.readBytes': { scenario: WRITES, refusal: NO_WRITES },
    'server/call/files.readText': { scenario: FILES, refusal: NO_FILES },
    'server/call/files.watch': { scenario: CHANGED_PATHS, refusal: NO_FILES, cleanup: FILES },
    'server/call/files.write': { scenario: WRITES, refusal: NO_WRITES },
    'server/call/files.writeBytes': { scenario: WRITES, refusal: NO_WRITES },
    'server/call/problems.clear': { scenario: REPORTS, refusal: NO_REPORT },
    'server/call/projectSettings.get': { scenario: CHOSEN },
    // One watch follows a field of either scope, and its stop is the same.
    'server/call/projectSettings.watch': { scenario: CHOSEN, cleanup: MACHINE_SETTING },
    'server/call/problems.report': { scenario: REPORTS, refusal: NO_REPORT },
    'server/event/launch.status': { scenario: FOLLOWS, refusal: FOLLOWS },
    'server/event/project.closed': { scenario: FOLLOWS, refusal: FOLLOWS },
    'server/event/project.opened': { scenario: FOLLOWS, refusal: FOLLOWS },
    'server/provider/defineLaunchSource': { scenario: LISTS_LAUNCHES, refusal: DEFINES_SOURCES, cleanup: LISTS_LAUNCHES },
    'server/provider/defineProblemSource': { scenario: REPORTS, refusal: DEFINES_SOURCES },
    'server/provider/defineMachineSource': {
        scenario: 'lists the places of a machine source, and describes a start for the machine to run until the person stops it',
        refusal: 'defines a machine source only when its manifest asks for it and lists it, also once installed'
    },
    'server/provider/defineAgentProvider': {
        scenario: 'describes an agent for the machine to offer among its providers, with the program a chat starts and the models it names',
        refusal: 'defines an agent provider only when its manifest asks for it, names it as proposed and lists it'
    },
    'server/provider/defineNotificationChannel': {
        scenario: 'hands a notification channel what to tell a person, and keeps a channel that throws to its own log',
        refusal: 'defines a notification channel only when its manifest asks for it and lists it'
    },
    'server/provider/defineReference': {
        scenario: 'offers a reference and a slash command of server/ in a chat, and puts what each answers in the prompt',
        refusal: 'defines a reference and a slash command only when its manifest asks for them and lists them, also as an extension a person installed'
    },
    'server/provider/defineSlashCommand': {
        scenario: 'offers a reference and a slash command of server/ in a chat, and puts what each answers in the prompt',
        refusal: 'defines a reference and a slash command only when its manifest asks for them and lists them, also as an extension a person installed'
    },
    'server/provider/defineUiSource': {
        scenario: 'answers a block with what a UI source reads for its project, and nothing for a throw or an answer that is too large',
        refusal: 'defines a UI source only when its manifest asks for it, names it as proposed and lists it'
    },
    'server/call/log.error': { scenario: SECRET },
    'server/call/log.info': { scenario: SECRET },
    'server/call/machine.linuxRuntime': {
        scenario: 'tells a machine source where Ruimte for Linux comes from, only with machineSources.provide',
        refusal: 'tells a machine source where Ruimte for Linux comes from, only with machineSources.provide'
    },
    'server/call/onEvent': { scenario: HEARS, cleanup: DEAF },
    'server/call/secrets.get': { scenario: SECRET },
    'server/call/secrets.set': { scenario: SECRET },
    'server/call/secrets.delete': { scenario: 'reads a secret it deleted as one it never kept' },
    'server/call/storage.machine.delete': { scenario: 'reads a key it deleted as one it never wrote' },
    'server/call/storage.machine.get': { scenario: LOADS },
    'server/call/storage.machine.keys': { scenario: OWN_KEYS },
    'server/call/storage.machine.set': { scenario: LOADS },
    'server/call/storage.machine.watch': { scenario: OWN_KEYS, cleanup: OWN_KEYS },
    'server/call/terminals.open': { scenario: PROFILE, refusal: EACH_TERMINAL },
    'server/call/terminals.read': { scenario: EACH_TERMINAL, refusal: EACH_TERMINAL },
    'server/call/terminals.write': { scenario: PROFILE, refusal: EACH_TERMINAL },
    'server/call/terminals.stop': { scenario: STOPS_TERMINAL, refusal: EACH_TERMINAL },
    'server/call/unwrap': { scenario: UNWRAPS },
    'server/event/chat.event': { scenario: HEARS, refusal: HEARS },
    'server/call/languageServers.add': { scenario: ADDS_SERVER, refusal: ADDS_SERVER },
    'server/provider/defineNodeContext': { scenario: 'tells an agent what a node of its own holds, and nothing of a node it says nothing about' },
    'server/provider/defineAgentTool': { scenario: TOOL, refusal: TOOL },
    'server/provider/defineTerminalProfile': { scenario: PROFILE, refusal: DEFINES },
    'server/provider/defineServer': { scenario: LOADS }
};

function gaps(reason: string, rows: readonly ExtensionApiRow[]): Partial<Record<ExtensionApiRow, string>> {
    return Object.fromEntries(rows.map((row) => [row, reason]));
}

/*
 * The rows no scenario holds yet, each with why. A row leaves this list with the scenario that holds it; none joins it
 * without a reason, and a call the API gains is not here until someone decides it belongs.
 */
export const EXTENSION_API_KNOWN_GAPS: Readonly<Partial<Record<ExtensionApiRow, string>>> = {
    ...gaps(`Draws Ruimte's own chat on a chat core no world of the suite runs. Its refusal is held: ${HOOK_REFUSED}.`, ['client/call/Chat']),
    ...gaps('Read by the pack, the store or the loader before any code of the extension runs, and a world of the suite starts after that.', [
        'manifest/contribution/activation',
        'manifest/contribution/autostart',
        'manifest/contribution/category',
        'manifest/contribution/color',
        'manifest/contribution/description',
        'manifest/contribution/publisher',
        'manifest/contribution/themes',
        'manifest/contribution/version'
    ]),
    ...gaps(`Runs on the clock of a real process, which no world moves on, and its shortest wait is 10 seconds. What it refuses is held: ${SCHEDULES}.`, [
        'server/call/schedule'
    ])
};

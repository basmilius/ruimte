/*
 * Every call of `ProjectApi` against the project of a test, for `createTestHost` and `createTestServer` alike: held as the client
 * host and the machine hold it, then answered by what the test scripted under the path of the call, or from the project in memory.
 * A call with no line here works too, on the answer a test gives it.
 */
import { diagramProblemIn } from '@adecore/diagram/protocol';
import { applyDrawingEdit } from '@adecore/drawing';
import {
    canvasTextProblem,
    chatCommandProblem,
    EXTENSION_FILE_MAX_BYTES,
    EXTENSION_SEARCH_MAX_LIMIT,
    EXTENSION_TEXT_MAX_BYTES,
    extensionActionOutputGap,
    extensionActionOutputOf,
    extensionActionOutputToWire,
    fileTooLargeMessage,
    isUint8Array,
    nodeDataProblem
} from '@ruimte/contracts/extension-client';
import { contextSelection } from '@ruimte/contracts/extension-context';
import { extensionCallAction, extensionCallAnswer, extensionCallOutput, type ExtensionProjectCall } from '@ruimte/contracts/extension-project-calls';
import { parseExtensionProjectArgs } from '@ruimte/contracts/extension-project-inputs';
import { extensionChatFor } from '@ruimte/contracts/extension-results';
import { diagramLimitProblem, drawingLimitProblem, extensionDrawingElementOf } from '@ruimte/contracts/extension-sheets';
import { nodeDataConflict, nodeDataVersion } from '@ruimte/contracts/extension-storage';
import { arrangeRects } from '@ruimte/contracts/node-defaults';
import { isProjectIconName } from '@ruimte/contracts/project-icons';
import { slugOf } from '@ruimte/contracts/slug';
import type * as Project from '../../../../packages/extension/project';
import type * as PublicTesting from '../../../../packages/extension/testing';
import type { ProjectCallHandlers } from './calls/call.ts';
import { newViewName } from './calls/view-name.ts';
import { gitPathRefusal, gitPathsRefusal } from './file-rules.ts';
import {
    agentStartRefusal,
    chatStopRefusal,
    chatUnqueueRefusal,
    chatWorkingRefusal,
    terminalProfileRefusal,
    terminalStopRefusal,
    terminalWriteRefusal,
    type Refusal
} from './policy.ts';
import { errorText, Refused, wire, type HostNode, type TestDrawing, type TestProject } from './test-project.ts';

type Handled = Exclude<keyof ProjectCallHandlers, `problems.${string}` | 'files.watch'>;
type ArgsOf<Name extends Handled> = ProjectCallHandlers[Name] extends (context: never, ...args: infer Args) => unknown ? Args : never;
type ValueOf<Name extends Handled> = Awaited<ReturnType<ProjectCallHandlers[Name]>>;

// A started chat of the project in memory, whose worktree `shaped` adds.
type Answered<Value> = Value extends Project.StartedAgent ? Project.NodeRef : Value;

interface TestCallRules<Args extends unknown[], Value> {
    // What Ruimte refuses before the machine or a person answers.
    held?(project: TestProject, ...args: Args): void | Promise<void>;
    // What a client asks its person first. The call answers false when they keep it.
    asks?(project: TestProject, ...args: Args): { title: string; body: string };
    // What the project in memory answers.
    answer?(project: TestProject, ...args: Args): Answered<Value> | Promise<Answered<Value>>;
    // What the call answers of what a test scripted, which may leave out what a test rarely cares for.
    shaped?(project: TestProject, answer: unknown, ...args: Args): Value | Promise<Value>;
}

type TestCalls = { [Name in Handled]?: TestCallRules<ArgsOf<Name>, ValueOf<Name>> } & {
    // Actions on the machine: one the project of a test answers itself, and one it holds to the project folder.
    'chats.inspect': TestCallRules<[chat: Project.NodeRef], Project.ChatState>;
    'worktrees.diff': TestCallRules<[worktree: Project.WorktreeRef], Project.WorktreeDiff>;
    'worktrees.list': TestCallRules<[], Project.ListedWorktrees>;
};

const EMPTY_DRAWING: TestDrawing = { rev: 0, elements: [], changedAt: new Map() };
const EMPTY_DIAGRAM: Project.Diagram = { rev: 0, title: '', direction: 'right', nodes: [], groups: [], edges: [] };
// What runs in these belongs to their id.
const KEPT_TO_ONE: ReadonlySet<string> = new Set(['terminal', 'chat', 'design', 'extension', 'unknown']);
const DUPLICATE_OFFSET = 32;
export const RUN_STOPPED = 'The run was stopped';

function assertTextFits(text: string): void {
    if (new TextEncoder().encode(text).byteLength > EXTENSION_TEXT_MAX_BYTES) {
        throw new Refused('limit', `One write carries at most ${EXTENSION_TEXT_MAX_BYTES} bytes of text`);
    }
}

function assertNodeData(data: unknown): void {
    const problem = data === undefined ? null : nodeDataProblem(data);

    if (problem !== null) {
        throw new Refused('limit', problem);
    }
}

function assertFits(problem: string | null): void {
    if (problem !== null) {
        throw new Refused('limit', problem);
    }
}

function assertCanvasText(text: string): void {
    assertFits(canvasTextProblem(text));
}

/* What moves with these: every node a group among them holds, and what the groups in it hold in turn. */
function withMembers(project: TestProject, ids: readonly string[]): Set<string> {
    const going = new Set(ids);

    // A group comes into the set before its members do, and a `Set` goes on over what it gains.
    for (const id of going) {
        for (const node of project.nodes.values()) {
            if (node.groupId === id) {
                going.add(node.id);
            }
        }
    }

    return going;
}

/* Puts a node at a corner, with what it holds as far from it as before. */
function moveWithMembers(project: TestProject, id: string, corner: { x: number; y: number }): void {
    const { bounds } = project.nodes.get(id)!;
    const shift = { x: corner.x - bounds.x, y: corner.y - bounds.y };

    if (shift.x === 0 && shift.y === 0) {
        return;
    }

    for (const moved of withMembers(project, [id])) {
        const from = project.nodes.get(moved)!.bounds;

        project.changeNode(moved, { bounds: { ...from, x: from.x + shift.x, y: from.y + shift.y } });
    }
}

function moveToView(project: TestProject, items: readonly { id: string }[], view: Project.ViewRef, options?: { dropLines?: boolean }): void {
    const source = project.canvasOf(items.map((item) => item.id));

    if (!project.views.some((each) => each.id === view.id && each.kind === 'canvas')) {
        throw new Refused('no-canvas', `${view.id} is no canvas of this project`);
    }

    if (source === view.id) {
        throw new Refused('refused', `These already stand on ${view.id}`);
    }

    const going = withMembers(
        project,
        items.map((item) => item.id)
    );
    const nodes = [...going].filter((id) => project.nodes.has(id));
    const kept = project.edges.filter((edge) => going.has(edge.from) === going.has(edge.to));

    project.assertRoom(view.id, nodes.length);

    if (kept.length < project.edges.length && options?.dropLines !== true) {
        throw new Refused('refused', `This move cuts ${project.edges.length - kept.length} lines to what stays; pass dropLines to move without them`);
    }

    project.edges.splice(0, project.edges.length, ...kept);

    for (const id of nodes) {
        const { groupId } = project.nodes.get(id)!;

        project.changeNode(id, { viewId: view.id, groupId: groupId !== null && going.has(groupId) ? groupId : null });
    }

    for (const id of going) {
        const text = project.texts.get(id);

        if (text !== undefined) {
            text.viewId = view.id;
        }
    }

    project.changed();
}

function duplicateView(project: TestProject, view: Project.ViewRef): Project.ViewRef {
    const { kind, name } = project.viewNamed(view);

    if (kind !== 'canvas' && kind !== 'drawing' && kind !== 'diagram') {
        throw new Refused('refused', `${view.id} is a ${kind} view; only a canvas, a drawing or a diagram can be duplicated`);
    }

    const copy = project.addView(kind, `${name} copy`, view.id);
    const drawing = project.drawings.get(view.id);
    const diagram = project.diagrams.get(view.id);

    if (drawing !== undefined) {
        project.drawings.set(copy.id, { rev: 0, elements: structuredClone(drawing.elements), changedAt: new Map() });
    }

    if (diagram !== undefined) {
        project.diagrams.set(copy.id, { ...structuredClone(diagram), rev: 0 });
    }

    const copies = new Map<string, string>();

    for (const { id, ...node } of [...project.nodes.values()].filter((each) => each.viewId === view.id && each.kind !== 'design')) {
        copies.set(id, project.placeNode(node.kind, copy.id, { ...node.bounds }, structuredClone({ ...node, viewId: copy.id, groupId: null })).id);
    }

    for (const [from, to] of copies) {
        const groupId = copies.get(project.nodes.get(from)!.groupId ?? '');

        if (groupId !== undefined) {
            project.changeNode(to, { groupId });
        }
    }

    for (const { from, to } of [...project.edges]) {
        if (copies.has(from) && copies.has(to)) {
            project.addEdge(copies.get(from)!, copies.get(to)!);
        }
    }

    for (const text of [...project.texts.values()].filter((each) => each.viewId === view.id)) {
        project.addText({ viewId: copy.id, at: text }, text.text, text.color);
    }

    return copy;
}

function editDrawing(project: TestProject, view: Project.ViewRef, { rev, ...edit }: Project.DrawingEdit): { rev: number; added: string[] } {
    project.viewNamed(view, 'drawing');

    const { rev: current, elements, changedAt } = project.drawings.get(view.id) ?? EMPTY_DRAWING;
    const named = [...(edit.update ?? []).map((patch) => patch.id), ...(edit.remove ?? [])];

    assertFits(drawingLimitProblem(elements.length, edit));

    if (rev > current || named.some((id) => (changedAt.get(id) ?? 0) > rev)) {
        throw new Refused('conflict', `What this edit names changed after rev ${rev}; the drawing is at ${current} now`);
    }

    let made = 0;
    // The rev in it, so an id is never given twice, also where the element that had it went.
    const applied = applyDrawingEdit(elements, edit, { id: () => `el-${current + 1}-${++made}`, seed: () => 1 });

    if (!applied.ok) {
        throw new Refused('refused', applied.problems[0]!.message);
    }

    const next = current + 1;

    project.drawings.set(view.id, {
        rev: next,
        elements: applied.elements,
        changedAt: new Map([...changedAt, ...[...named, ...applied.added].map((id) => [id, next] as const)])
    });

    return { rev: next, added: applied.added };
}

/* A test that gave no files answers each call itself, so a call nothing answers says so rather than that a file is missing. */
function withFiles(project: TestProject, call: ExtensionProjectCall): void {
    if (project.files === null) {
        throw unanswered(call);
    }
}

function unanswered(call: string): Refused {
    return new Refused('unavailable', `Nothing answers ${call} in this test. Give it under answers`);
}

/* The write the machine holds to the version a file has, and to the name being free. */
function writeOver(project: TestProject, path: string, contents: string | Uint8Array, version: string | undefined, over: boolean): string {
    const key = project.keyOf(path);
    const there = project.files !== null && Object.hasOwn(project.files, key);

    if (version !== undefined && (!there || project.versionOf(key) !== version)) {
        throw new Refused('conflict', 'That file changed since it was read');
    }

    if (there && !over && version === undefined) {
        throw new Refused('exists', `${path} is already there`);
    }

    return project.writeFile(path, contents);
}

/* Something to move or remove, in a test that gave the project files. */
function assertThere(project: TestProject, path: string): void {
    if (project.files !== null && !project.isThere(path)) {
        throw new Refused('not-found', `${path} is not there`);
    }
}

function assertFree(project: TestProject, path: string): void {
    if (project.isThere(path)) {
        throw new Refused('exists', `${path} is already there`);
    }
}

function heldRepository(project: TestProject, options: { repository?: string } | undefined): void {
    project.inProject(options?.repository ?? '.');
}

/* The same for a call that hands out the contents of files or puts them in the index. */
export function heldContents(project: TestProject, paths: readonly string[], options: { repository?: string } | undefined): void {
    heldRepository(project, options);
    assertAllowed(gitPathsRefusal(project.inProject('.'), paths));
}

/* The same for one that only narrows to a path, which may lie in the repository above the project. */
function heldNarrowed(project: TestProject, options: { repository?: string; path?: string } | undefined): void {
    heldRepository(project, options);
    assertAllowed(gitPathsRefusal(project.inProject('.'), options?.path === undefined ? [] : [options.path], gitPathRefusal));
}

function sameWorktree(one: Project.WorktreeRef, other: Project.WorktreeRef): boolean {
    return one.branch === other.branch && (one.repository ?? '.') === (other.repository ?? '.');
}

/* Writes a worktree down with the chat that works in it, for the next `worktrees.list`. */
function keepWorktree(project: TestProject, { branch, repository = '.', absolutePath }: Project.StartedWorktree, chat: Project.NodeRef | undefined): void {
    const nodes = chat === undefined ? [] : [{ id: chat.id }];
    const known = project.worktrees.find((each) => sameWorktree(each, { branch, repository }));

    if (known === undefined) {
        project.worktrees.push({ branch, repository, absolutePath, nodes, from: null, changed: 0, untracked: 0, ahead: 0 });
    } else {
        known.nodes.push(...nodes);
    }
}

type Providers = { id: string; models: { id: string }[] }[];

/* A model the providers a test answers do not have is refused as the machine refuses it; without that answer any goes. */
async function assertModel(project: TestProject, { provider, model }: Project.AgentStartOptions): Promise<void> {
    const scripted = project.answerTo('providers.list') as (() => Providers | Promise<Providers>) | undefined;
    const providers = model === undefined || scripted === undefined ? [] : await scripted();
    const chosen = provider === undefined ? providers[0] : providers.find(({ id }) => id === provider);

    if (chosen !== undefined && !chosen.models.some(({ id }) => id === model)) {
        throw new Refused('not-found', `${model} is not a known model for ${chosen.id}`);
    }
}

/* The worktree of a branch, one the project has or a new one, on a branch named after `title` without one. */
async function madeWorktree(project: TestProject, { branch, repository = '.' }: Project.AgentWorktree, title: string): Promise<Project.MadeWorktree> {
    const scripted = project.answerTo('worktrees.list') as (() => Project.ListedWorktrees | Promise<Project.ListedWorktrees>) | undefined;
    const known = [...((await scripted?.())?.worktrees ?? []), ...project.worktrees];
    const held = branch === undefined ? undefined : known.find((each) => sameWorktree(each, { branch, repository }));
    const slug = slugOf(title, 'agent');
    let name = branch ?? slug;

    for (let count = 2; branch === undefined && known.some((each) => each.branch === name); count += 1) {
        name = `${slug}-${count}`;
    }

    return {
        branch: name,
        repository,
        absolutePath: held?.absolutePath ?? `/worktrees/${name.replaceAll('/', '-')}`,
        created: held === undefined
    };
}

/* A write answers the version it wrote, `2` when the test's answer names none. */
function writtenVersion(answer: unknown): string {
    return typeof answer === 'string' ? answer : '2';
}

/* What an agent reads of a terminal or a chat. A chat is the machine's, with or without a node, so one in a view of its own reads too. */
function threadText(project: TestProject, id: string, kind: 'terminal' | 'chat'): string {
    const chat = kind === 'chat' ? project.chats.get(id) : undefined;

    if (chat !== undefined) {
        return chat.text;
    }

    const node = project.nodes.get(id);

    if (node?.kind === kind) {
        return node.text;
    }

    // One in a view of its own, whose screen no test gave a text.
    if (!project.views.some((view) => view.id === id && view.kind === kind)) {
        throw new Refused('not-found', `No ${kind} ${id} in this project`);
    }

    return '';
}

function assertAllowed(refused: Refusal | null): void {
    if (refused !== null) {
        throw new Refused(refused.code, refused.message);
    }
}

/* A terminal of the test beside what the machine would keep of who opened it. */
function terminalOf(project: TestProject, id: string) {
    const terminal = project.terminals.find((candidate) => candidate.id === id);

    return { terminal, record: terminal === undefined ? null : { openedBy: terminal.openedBy === 'extension' ? project.id : undefined } };
}

/* Ends a terminal that runs and tells it was cut short, or answers false for one that ended before. */
function stopTerminal(project: TestProject, terminal: PublicTesting.TestTerminal | undefined): boolean {
    if (terminal === undefined || terminal.stopped === true) {
        return false;
    }

    terminal.stopped = true;
    project.tell('terminal.exited', () => ({ terminal: { id: terminal.id }, exitCode: null }));

    return true;
}

function chatWorks(project: TestProject, id: string): boolean {
    return (project.chats.get(id)?.status ?? project.nodes.get(id)?.agent?.status) === 'running';
}

function assertIdle(project: TestProject, { id }: { id: string }): void {
    assertAllowed(chatWorkingRefusal(id, chatWorks(project, id)));
}

/* A turn the extension has the agent take, which counts as a message of its own. */
function holdSummary(project: TestProject, chat: { id: string }): void {
    assertIdle(project, chat);
    project.countSend(chat.id);
}

/* A node as `canvas.ownNodes` answers it: none for one that is not the extension's. */
export function ownNode(node: HostNode): Project.ExtensionNode[] {
    return node.extension === undefined
        ? []
        : [
              {
                  id: node.id,
                  type: node.extension.type,
                  title: node.title,
                  data: wire<Project.Json>(node.data ?? null),
                  dataVersion: node.dataVersion ?? 1,
                  version: nodeDataVersion(node.data),
                  view: { id: node.viewId }
              }
          ];
}

function assertCanvas(project: TestProject, view: Project.ViewRef | undefined): void {
    if (view !== undefined && !project.views.some((each) => each.id === view.id && each.kind === 'canvas')) {
        throw new Refused('no-canvas', `${view.id} is no canvas of this project`);
    }
}

const CALLS: TestCalls = {
    'files.readText': {
        held: (project, path) => void project.readableInProject(path),
        answer(project, path) {
            withFiles(project, 'files.readText');

            const { contents, version } = project.fileAt(path);

            if (typeof contents !== 'string') {
                throw new Refused('refused', `${path} is not a text file`);
            }

            return { text: contents, version };
        },
        shaped(_project, answer, _path, options) {
            const read = typeof answer === 'string' ? { text: answer, version: '1' } : (answer as Project.VersionedText);

            return options?.version === true ? read : read.text;
        }
    },
    'files.readBytes': {
        held: (project, path) => void project.readableInProject(path),
        answer(project, path) {
            withFiles(project, 'files.readBytes');

            const { contents, version } = project.fileAt(path);

            return { bytes: typeof contents === 'string' ? new TextEncoder().encode(contents) : contents, version };
        },
        shaped(_project, answer, path, options) {
            const { bytes, version } = isUint8Array(answer) ? { bytes: answer, version: '1' } : (answer as Project.VersionedBytes);

            if (!isUint8Array(bytes)) {
                throw new Refused('failed', 'files.readBytes under answers has to give a Uint8Array, or one with its version');
            }

            if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
                throw new Refused('limit', fileTooLargeMessage(path));
            }

            return options?.version === true ? { bytes, version } : bytes;
        }
    },
    'files.write': {
        held(project, path, text) {
            assertTextFits(text);
            project.readableInProject(path);
        },
        answer(project, path, text, options) {
            withFiles(project, 'files.write');

            return writeOver(project, path, text, options?.version, true);
        },
        shaped: (_project, answer) => writtenVersion(answer)
    },
    'files.writeBytes': {
        held(project, path, bytes) {
            if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
                throw new Refused('limit', fileTooLargeMessage(path));
            }

            project.readableInProject(path);
        },
        answer(project, path, bytes, options) {
            withFiles(project, 'files.writeBytes');

            return writeOver(project, path, bytes, options?.version, options?.replace === true);
        },
        shaped: (_project, answer) => writtenVersion(answer)
    },
    'files.list': {
        held: (project, folder) => void project.readableInProject(folder),
        answer(project, folder) {
            withFiles(project, 'files.list');

            return project.listFolder(folder);
        }
    },
    'files.find': {
        held: (project, options) => void project.readableInProject(options?.folder ?? '.'),
        answer(project, options) {
            withFiles(project, 'files.find');

            return project.findFiles(options ?? {});
        }
    },
    'files.search': {
        held: (project, _text, options) => void project.readableInProject(options?.folder ?? '.'),
        answer(project, text, options) {
            withFiles(project, 'files.search');

            return project.searchFiles(text, options ?? {});
        }
    },
    'files.createFolder': {
        held: (project, path) => void project.readableInProject(path),
        answer(project, path) {
            withFiles(project, 'files.createFolder');
            assertFree(project, path);
            project.makeFolder(path);
        }
    },
    'files.rename': {
        held(project, path, to) {
            project.readableInProject(path);
            assertThere(project, path);
            project.readableInProject(to);
        },
        answer(project, path, to) {
            withFiles(project, 'files.rename');
            project.movable(path);

            if (project.keyOf(to).startsWith(`${project.keyOf(path)}/`)) {
                throw new Refused('refused', `${path} cannot be moved into itself`);
            }

            assertFree(project, to);
            project.moveAway(path, to);
        }
    },
    'files.remove': {
        held(project, path) {
            project.readableInProject(path);
            assertThere(project, path);
        },
        // As the client asks its person, with nothing gone while they keep it.
        asks: (project, path) => ({
            title: `Move ${path.split('/').at(-1)} to trash?`,
            body: `${project.name} asks to remove ${path}. It goes to the trash on this project's machine, where you can restore it.`
        }),
        answer(project, path) {
            withFiles(project, 'files.remove');
            project.movable(path);
            project.moveAway(path, null);

            return true;
        }
    },
    'git.status': { held: (project, options) => heldRepository(project, options) },
    'git.diff': { held: (project, path, options) => heldContents(project, [path], options) },
    'git.log': { held: heldNarrowed },
    'git.refs': { held: (project, options) => heldRepository(project, options) },
    'git.tags': { held: (project, options) => heldRepository(project, options) },
    'git.repositories': { held: (project) => heldRepository(project, undefined) },
    'git.blob': { held: (project, path, options) => heldContents(project, [path], options) },
    'git.compare': { held: (project, _from, _to, options) => heldNarrowed(project, options) },
    'git.stage': { held: heldContents },
    'git.unstage': { held: heldContents },
    'git.commit': { held: (project, _message, options) => heldContents(project, options?.paths ?? [], options) },
    'git.createBranch': { held: (project, _name, options) => heldRepository(project, options) },
    'git.fetch': { held: (project, options) => heldRepository(project, options) },
    'worktrees.diff': { held: heldRepository },
    'worktrees.create': {
        held: (project, _branch, options) => heldRepository(project, options),
        answer: async (project, branch, options) => madeWorktree(project, { ...options, branch }, ''),
        shaped(project, answer) {
            const made = answer as Project.MadeWorktree;

            keepWorktree(project, made, undefined);

            return made;
        }
    },
    'worktrees.list': {
        answer: () => ({ worktrees: [], truncated: false }),
        shaped(project, answer) {
            const { worktrees, truncated } = answer as Project.ListedWorktrees;

            return { worktrees: [...worktrees, ...project.worktrees.filter((made) => !worktrees.some((each) => sameWorktree(each, made)))], truncated };
        }
    },
    'canvas.nodes': {
        held: (project, options) => assertCanvas(project, options?.view),
        answer: (project, options) =>
            [...project.nodes.values()].filter((node) => options?.view === undefined || node.viewId === options.view.id).map((node) => project.info(node.id))
    },
    'canvas.texts': {
        held: (project, options) => assertCanvas(project, options?.view),
        answer: (project, options) =>
            [...project.texts.values()]
                .filter((text) => options?.view === undefined || text.viewId === options.view.id)
                .map(({ viewId, ...text }) => ({
                    ...text,
                    view: { id: viewId }
                }))
    },
    'canvas.ownNodes': {
        answer: (project, options) => [...project.nodes.values()].flatMap(ownNode).filter((node) => options?.type === undefined || node.type === options.type)
    },
    'canvas.createNote': {
        held: (_project, text) => assertCanvasText(text),
        answer(project, text, options) {
            const created = project.addNode('note', project.placeOf(options), {
                ...(options?.title === undefined ? {} : { title: options.title }),
                text,
                color: options?.color ?? null
            });

            project.notes.push(created.id);

            return created;
        }
    },
    'canvas.createFile': {
        held: (project, path) => void project.readableInProject(path),
        answer(project, path, options) {
            // Its node hands a file viewer the text, so it holds to the project as a read does.
            if (project.files !== null) {
                project.fileAt(path);
            }

            return project.addNode('file', project.placeOf(options), { path });
        }
    },
    'canvas.createBrowser': { answer: (project, url, options) => project.addNode('browser', project.placeOf(options), { url }) },
    'canvas.createNode': {
        held: (_project, _type, options) => assertNodeData(options?.data),
        answer(project, type, options) {
            const defined = project.definedNode(type);
            const dataVersion = options?.dataVersion ?? defined.dataVersion;
            const data = options?.data ?? defined.data();

            assertNodeData(data);

            return project.addNode(
                'extension',
                project.placeOf(options),
                {
                    title: options?.title ?? defined.title,
                    extension: { id: project.id, type },
                    data: wire(data),
                    ...(dataVersion === undefined ? {} : { dataVersion })
                },
                defined.size
            );
        }
    },
    'canvas.update': {
        held: (_project, _node, patch) => assertNodeData(patch.data),
        answer(project, node, patch) {
            const { bounds, title, extension, data } = project.nodeOnCanvas(node);

            if ((patch.data !== undefined || patch.version !== undefined) && extension?.id !== project.id) {
                throw new Refused('refused', `${node.id} is no node of ${project.id}, so its data is not its to write`);
            }

            const conflict = nodeDataConflict(node.id, data, patch.version);

            if (conflict !== null) {
                throw new Refused('conflict', conflict);
            }

            if (patch.color !== undefined && extension !== undefined) {
                throw new Refused('refused', `${node.id} draws its own look, so it takes no color`);
            }

            // One event for each node, also for a group that moves and grows at once.
            project.tellingNodes(() => {
                moveWithMembers(project, node.id, { x: patch.x ?? bounds.x, y: patch.y ?? bounds.y });
                project.changeNode(node.id, {
                    title: patch.title ?? title,
                    ...(patch.color === undefined ? {} : { color: patch.color }),
                    bounds: { ...project.nodes.get(node.id)!.bounds, width: patch.width ?? bounds.width, height: patch.height ?? bounds.height },
                    ...(patch.data === undefined ? {} : { data: wire(patch.data) }),
                    ...(patch.dataVersion === undefined ? {} : { dataVersion: patch.dataVersion })
                });
            });
        }
    },
    'canvas.writeNote': {
        held: (_project, _node, text) => assertCanvasText(text),
        answer(project, node, text) {
            if (project.nodeOnCanvas(node).kind !== 'note') {
                throw new Refused('refused', `${node.id} is no note`);
            }

            project.changeNode(node.id, { text });
        }
    },
    'canvas.arrange': {
        answer(project, nodes, layout) {
            const ids = [...new Set(nodes.map((node) => node.id))];
            const placed = ids.map((id) => project.nodeOnCanvas({ id }));

            project.canvasOf(ids);

            const holder = placed.find((node) => placed.some((other) => other !== node && withMembers(project, [node.id]).has(other.id)));

            if (holder !== undefined) {
                throw new Refused('refused', `${holder.id} is a group and takes along what it holds; name the group or its nodes`);
            }

            const rects = arrangeRects(
                placed.map(({ bounds: { x, y, width, height } }) => ({ x, y, w: width, h: height })),
                layout
            );

            for (const [index, { id }] of placed.entries()) {
                moveWithMembers(project, id, rects[index]!);
            }
        }
    },
    'canvas.group': {
        answer(project, nodes) {
            const ids = nodes.map((node) => node.id);

            for (const node of nodes) {
                project.nodeOnCanvas(node);
            }

            const group = project.addGroup(ids, project.canvasOf(ids));

            if (group === null) {
                throw new Refused('refused', 'These nodes make no group');
            }

            return group;
        }
    },
    'canvas.link': {
        answer(project, from, to) {
            const { viewId } = project.nodeOnCanvas(from);

            if (project.nodes.get(to.id)?.viewId !== viewId) {
                throw new Refused('not-found', `No node ${to.id} on the canvas of ${from.id}`);
            }

            if (from.id === to.id) {
                throw new Refused('refused', 'No line goes from a node to itself, or to or from a folded one');
            }

            project.tellingNodes(() => {
                project.addEdge(from.id, to.id);
                project.changed();
            });
        }
    },
    'canvas.unlink': {
        answer(project, from, to) {
            project.nodeOnCanvas(from);

            const kept = project.edges.filter((edge) => !((edge.from === from.id && edge.to === to.id) || (edge.from === to.id && edge.to === from.id)));

            if (kept.length < project.edges.length) {
                project.tellingNodes(() => {
                    project.edges.splice(0, project.edges.length, ...kept);
                    project.changed();
                });
            }
        }
    },
    'canvas.createText': {
        held: (_project, text) => assertCanvasText(text),
        answer: (project, text, options) => project.addText(project.placeOf(options), text)
    },
    'canvas.updateText': {
        held: (_project, _text, patch) => assertCanvasText(patch.text ?? ''),
        answer: (project, text, patch) => project.changeText(text, patch)
    },
    'canvas.duplicate': {
        answer(project, node) {
            const { kind, viewId, title, text, color, bounds, path, url } = project.nodeOnCanvas(node);

            if (KEPT_TO_ONE.has(kind)) {
                throw new Refused('refused', `${node.id} is a ${kind} node, and what is in it goes with that node alone`);
            }

            return project.placeNode(
                kind,
                viewId,
                { ...bounds, x: bounds.x + DUPLICATE_OFFSET, y: bounds.y + DUPLICATE_OFFSET },
                { title, text, color, ...(path === undefined ? {} : { path }), ...(url === undefined ? {} : { url }) }
            );
        }
    },
    'canvas.moveToView': { answer: (project, items, view, options) => project.tellingNodes(() => moveToView(project, items, view, options)) },
    'views.list': { answer: (project) => project.views.map((view) => ({ ...view })) },
    'views.create': {
        answer(project, view) {
            if (view.kind === 'file') {
                project.readableInProject(view.path);

                // Its view hands a file viewer the text, so it holds to the project as a read does.
                if (project.files !== null) {
                    project.fileAt(view.path);
                }
            }

            const made = project.addView(view.kind, view.kind === 'separator' ? '' : newViewName(view));

            if (view.kind === 'canvas' || view.kind === 'drawing' || view.kind === 'diagram') {
                project.madeView(made.id);
            }

            return made;
        }
    },
    'views.rename': {
        answer(project, view, name) {
            const found = project.viewNamed(view);

            found.name = name;
            project.changed();
            project.tell('view.changed', () => ({ view: { ...found } }));
        }
    },
    'views.duplicate': { answer: (project, view) => project.tellingNodes(() => duplicateView(project, view)) },
    'views.setIcon': {
        answer(project, view, icon) {
            const found = project.viewNamed(view);

            if (found.kind === 'separator' || found.kind === 'subheader') {
                throw new Refused('refused', `${view.id} divides the sidebar and has no room for an icon`);
            }

            if (icon !== null && !isProjectIconName(icon)) {
                throw new Refused('refused', `${icon} is no icon a person picks from`);
            }

            found.icon = icon;
            project.changed();
            project.tell('view.changed', () => ({ view: { ...found } }));
        }
    },
    'drawings.read': {
        answer(project, view) {
            project.viewNamed(view, 'drawing');

            const { rev, elements } = project.drawings.get(view.id) ?? EMPTY_DRAWING;

            return wire({ rev, elements: elements.map(extensionDrawingElementOf) });
        }
    },
    'drawings.edit': { answer: editDrawing },
    'diagrams.read': {
        answer(project, view) {
            project.viewNamed(view, 'diagram');

            return wire(project.diagrams.get(view.id) ?? EMPTY_DIAGRAM);
        }
    },
    'diagrams.write': {
        held: (_project, _view, diagram) => assertFits(diagramLimitProblem(diagram)),
        answer(project, view, diagram) {
            project.viewNamed(view, 'diagram');

            const problem = diagramProblemIn(diagram);

            if (problem !== null) {
                throw new Refused('refused', problem);
            }

            const { rev } = project.diagrams.get(view.id) ?? EMPTY_DIAGRAM;

            if (diagram.rev !== rev) {
                throw new Refused('conflict', `The diagram is at rev ${rev}, the write was based on ${diagram.rev}`);
            }

            project.diagrams.set(view.id, { ...wire<Project.Diagram>(diagram), rev: rev + 1 });

            return { rev: rev + 1 };
        }
    },
    'chats.list': {
        // A test names no model, which only its own answer can say.
        answer: (project) =>
            [...project.chats.values()].map(({ id, provider, status }) => ({ id, provider, status, model: null, cwd: project.project?.folder ?? '' })),
        shaped(project, answer) {
            const seesStatus = project.permissions.has('agents.status');

            return (answer as Project.ChatSummary[]).map((chat) => extensionChatFor(chat, seesStatus));
        }
    },
    'chats.inspect': {
        answer(project, { id }) {
            const chat = project.chats.get(id);

            if (chat === undefined) {
                throw new Refused('not-found', `No chat ${id} in this project`);
            }

            return {
                id,
                title: chat.title,
                provider: chat.provider,
                model: 'default',
                mode: 'supervised',
                working: chatWorks(project, id),
                queued: 0,
                waitsOn: chat.status === 'needsYou' ? 'approval' : null,
                subagents: project.nodes.get(id)?.subagents?.length ?? 0,
                background: 0
            };
        }
    },
    // A test keeps the text of a chat and none of its items, so each line that holds the query counts as an item the agent wrote.
    'chats.search': {
        answer(project, query, { limit = EXTENSION_SEARCH_MAX_LIMIT } = {}) {
            const sought = query.toLowerCase();
            const matches = [...project.chats.values()].flatMap(({ id, title, text }) =>
                text.split('\n').flatMap((snippet, line) => {
                    const start = snippet.toLowerCase().indexOf(sought);

                    return start === -1
                        ? []
                        : [{ chat: { id }, title, item: `item-${line + 1}`, author: 'agent' as const, snippet, start, length: query.length, at: 0 }];
                })
            );

            return { matches: matches.slice(0, limit), truncated: matches.length > limit, unread: [] };
        }
    },
    // A test keeps no seq of a chat, so it reads the whole thread, as a machine does for a `since` it cannot answer.
    'chats.read': { answer: (project, chat) => ({ text: threadText(project, chat.id, 'chat'), seq: 0, whole: true }) },
    'chats.send': {
        held(project, chat, text) {
            const command = chatCommandProblem(text);

            if (command !== null) {
                throw new Refused('refused', command);
            }

            project.countSend(chat.id);
        },
        shaped(project, answer) {
            const sent = (answer as { turn: Project.TurnRef; queued: boolean } | undefined) ?? {
                turn: { id: `turn-${project.sentTurns.length + 1}` },
                queued: false
            };

            project.sentTurns.push(sent.turn);

            return sent;
        }
    },
    'chats.stop': {
        held: (project, { id }) => assertAllowed(chatStopRefusal(project.id, id, project.chats.get(id)?.started === true ? project.id : null)),
        answer(project, { id }) {
            const working = chatWorks(project, id);

            project.chats.get(id)!.status = 'idle';

            const node = project.nodes.get(id);

            if (node?.agent !== undefined) {
                node.agent = { ...node.agent, status: 'idle' };
            }

            return working;
        }
    },
    'chats.unqueue': {
        held: (project, chat, turn) =>
            assertAllowed(
                chatUnqueueRefusal(
                    project.id,
                    chat.id,
                    project.sentTurns.some((sent) => sent.id === turn.id)
                )
            )
    },
    'chats.configure': { held: assertIdle },
    'chats.compact': { held: holdSummary },
    'chats.summarize': { held: holdSummary },
    'agents.list': { answer: (project) => project.agents() },
    'agents.start': {
        async held(project, options = {}) {
            assertAllowed(agentStartRefusal(project.id, options, project.permissions));
            await assertModel(project, options);

            if (typeof options.worktree === 'object') {
                heldRepository(project, options.worktree);
            }
        },
        // The chat a test answered may leave out its worktree, which is one only the options ask for.
        async shaped(project, answer, options = {}) {
            const { worktree: given, ...chat } = answer as Project.NodeRef & { worktree?: Project.StartedWorktree | null };
            const { worktree, title = 'Chat' } = options;

            if (worktree === undefined) {
                return { ...chat, worktree: null };
            }

            const got = given ?? (await madeWorktree(project, worktree === true ? {} : worktree, title));
            const agent = { branch: got.branch, worktree: got.absolutePath, cwd: got.absolutePath };
            const node = project.nodes.get(chat.id);

            keepWorktree(project, got, chat);

            if (node?.agent !== undefined) {
                node.agent = { ...node.agent, ...agent };
            }

            return { ...chat, worktree: got };
        },
        answer(project, options = {}) {
            const { folder, hidden = false, provider = 'claude', title = 'Chat' } = options;

            // With a `folder`, as the machine does: a view of the project there.
            if (folder !== undefined && folder !== project.project?.folder) {
                const there = [...project.machine.projects.values()].find((state) => state.project?.folder === folder);

                if (there === undefined) {
                    throw new Refused('not-found', `No project in ${folder} on this machine`);
                }

                const elsewhere = project.on(there);
                const view = elsewhere.addChatView(title, provider, hidden);

                elsewhere.chats.get(view.id)!.started = true;

                return view;
            }

            const place = folder !== undefined || hidden ? null : project.agentPlace(options);

            if (place === null) {
                const view = project.addChatView(title, provider, hidden);

                project.chats.get(view.id)!.started = true;

                return view;
            }

            const created = project.addNode('chat', place, { title, agent: { provider, status: 'running' } });

            project.chats.set(created.id, { id: created.id, title, text: '', provider, status: 'running', started: true });

            return created;
        }
    },
    'terminals.read': { answer: (project, terminal) => threadText(project, terminal.id, 'terminal') },
    'terminals.open': {
        held(project, options) {
            const refused = options?.profile === undefined ? null : terminalProfileRefusal(project.manifest, options.profile, project.proposedAllowed);

            if (refused !== null) {
                throw new Refused(refused.code, refused.message);
            }
        },
        async answer(project, { command, profile, title, cwd, beside } = {}) {
            const spawn = profile === undefined ? undefined : await project.spawnOf(profile, cwd);
            const place = project.agentPlace({ beside });
            const opened =
                place === null
                    ? project.addView('terminal', title ?? 'Terminal')
                    : project.addNode('terminal', place, { ...(title === undefined ? {} : { title }), ...(cwd === undefined ? {} : { path: cwd }) });

            project.terminals.push({
                id: opened.id,
                openedBy: 'extension',
                needsYou: false,
                written: [],
                ...(command === undefined ? {} : { command }),
                ...(profile === undefined ? {} : { profile }),
                ...(spawn === undefined ? {} : { spawn }),
                ...(title === undefined ? {} : { title }),
                ...(cwd === undefined ? {} : { cwd })
            });

            return opened;
        }
    },
    'terminals.write': {
        answer(project, { id }, text) {
            const { terminal, record } = terminalOf(project, id);

            assertAllowed(terminalWriteRefusal(project.id, id, record, terminal?.needsYou === true));

            if (terminal?.stopped === true) {
                throw new Refused('unavailable', `The terminal ${id} does not run`);
            }

            terminal?.written.push(text);
        }
    },
    'terminals.stop': {
        answer(project, { id }) {
            const { terminal, record } = terminalOf(project, id);

            assertAllowed(terminalStopRefusal(project.id, id, record));

            return stopTerminal(project, terminal);
        }
    },
    'terminals.close': {
        answer(project, { id }) {
            const { terminal, record } = terminalOf(project, id);

            if (!project.nodes.has(id) && !project.views.some((view) => view.id === id)) {
                throw new Refused('not-found', `No terminal ${id} in this project`);
            }

            assertAllowed(terminalStopRefusal(project.id, id, record));

            // An id that became something else since, which the machine leaves alone too.
            if (project.nodes.get(id)?.kind !== 'terminal' && !project.views.some((view) => view.id === id && view.kind === 'terminal')) {
                throw new Refused('not-found', `No terminal ${id} in this project`);
            }

            stopTerminal(project, terminal);
            project.close(id);
        }
    },
    'context.read': {
        answer(project, { nodes, view }) {
            const selects = contextSelection({ nodeIds: nodes?.map((node) => node.id), viewId: view?.id });

            return [...project.nodes.values()]
                .filter((node) => selects(node.id, node.viewId))
                .map((node) => ({ id: node.id, kind: node.kind, title: node.title, text: node.text }));
        }
    }
};

function rulesOf(call: string): TestCallRules<unknown[], unknown> {
    // One table of handlers with arguments of their own, called with those `parseExtensionProjectArgs` held to the call.
    return Object.hasOwn(CALLS, call) ? (CALLS[call as Handled] as unknown as TestCallRules<unknown[], unknown>) : {};
}

/* The answer a test scripted, as the call answers it: an action's crosses the shapes of the machine, so a gap in it shows here too. */
async function scripted(project: TestProject, call: string, args: unknown[], signal: AbortSignal): Promise<unknown> {
    const answer = project.answerTo(call);

    if (answer === undefined) {
        return undefined;
    }

    // A test host gives the windows as the value `useUsageLimits` reads too.
    if (typeof answer !== 'function') {
        return { value: wire(answer) };
    }

    // The signal crosses as it is, which JSON would drop.
    const handed = call === 'agents.run' ? [args[0], { ...wire<object>(args[1] ?? {}), signal }] : wire<unknown[]>(args);
    let given: unknown;

    try {
        given = await answer(...handed);
    } catch (e) {
        // Whatever goes wrong on the machine is a Result, a TypeError too.
        throw e instanceof Refused ? e : new Refused('failed', errorText(e));
    }

    const mapped = extensionCallAction(call, args);

    if (mapped === null) {
        return { value: wire(given) };
    }

    const output = wire(extensionActionOutputToWire(mapped.action, extensionCallOutput(call, given)));
    const gap = extensionActionOutputGap(mapped.action, output);

    if (gap !== null) {
        throw new Refused('unavailable', gap);
    }

    return { value: extensionCallAnswer(call, extensionActionOutputOf(mapped.action, output)) };
}

async function answered(project: TestProject, call: ExtensionProjectCall, args: unknown[], signal: AbortSignal): Promise<unknown> {
    const { held, asks, answer, shaped } = rulesOf(call);

    await held?.(project, ...args);

    if (asks !== undefined) {
        const { title, body } = asks(project, ...args);

        if (!project.confirms(title, body)) {
            return false;
        }
    }

    const script = (await scripted(project, call, args, signal)) as { value: unknown } | undefined;

    if (script === undefined && answer === undefined) {
        throw unanswered(call);
    }

    const value = script === undefined ? await answer?.(project, ...args) : script.value;

    return wire(shaped === undefined ? value : await shaped(project, value, ...args));
}

/*
 * One call of `ProjectApi`. A refusal throws `Refused`, and an argument of the wrong shape a `TypeError`, the extension's own
 * mistake. Once `signal` aborts, the call answers `cancelled`, and the signal a scripted `agents.run` was handed aborts too.
 */
export async function runTestCall(project: TestProject, call: ExtensionProjectCall, given: readonly unknown[], signal?: AbortSignal): Promise<unknown> {
    project.permitCall(call);

    const parsed = parseExtensionProjectArgs(call, given);

    if (!parsed.ok) {
        throw new TypeError(parsed.message);
    }

    if (signal?.aborted === true) {
        throw new Refused('cancelled', RUN_STOPPED);
    }

    project.projectId();

    return untilAborted(signal, (stop) => answered(project, call, parsed.args, stop));
}

/* The arguments a call was given, without the undefined ones at the end. */
export function givenArgs(args: readonly unknown[]): unknown[] {
    return args.slice(0, args.findLastIndex((value) => value !== undefined) + 1);
}

/* The answer, or `cancelled` once the signal aborts, also for an answer that never comes. */
export async function untilAborted<Value>(signal: AbortSignal | undefined, answer: (signal: AbortSignal) => Promise<Value>): Promise<Value> {
    if (signal === undefined) {
        return answer(new AbortController().signal);
    }

    if (signal.aborted) {
        throw new Refused('cancelled', RUN_STOPPED);
    }

    const { promise, reject } = Promise.withResolvers<never>();
    const stop = (): void => reject(new Refused('cancelled', RUN_STOPPED));

    signal.addEventListener('abort', stop, { once: true });

    try {
        return await Promise.race([answer(signal), promise]);
    } finally {
        signal.removeEventListener('abort', stop);
    }
}

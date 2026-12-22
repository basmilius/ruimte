/*
 * Every call of `ProjectApi` against the project of a test, for `createTestHost` and `createTestServer` alike: held as the client
 * host and the machine hold it, then answered by what the test scripted under the path of the call, or from the project in memory.
 * A call with no line here works too, on the answer a test gives it.
 */
import {
    EXTENSION_FILE_MAX_BYTES,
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
import type * as Project from '../../../../packages/extension/project';
import type { ProjectCallHandlers } from './calls/call.ts';
import { terminalProfileRefusal, terminalWriteRefusal } from './policy.ts';
import { errorText, Refused, wire, type HostNode, type TestProject } from './test-project.ts';

type Handled = Exclude<keyof ProjectCallHandlers, `problems.${string}` | 'files.watch'>;
type ArgsOf<Name extends Handled> = ProjectCallHandlers[Name] extends (context: never, ...args: infer Args) => unknown ? Args : never;
type ValueOf<Name extends Handled> = Awaited<ReturnType<ProjectCallHandlers[Name]>>;

interface TestCallRules<Args extends unknown[], Value> {
    // What Ruimte refuses before the machine or a person answers.
    held?(project: TestProject, ...args: Args): void;
    // What a client asks its person first. The call answers false when they keep it.
    asks?(project: TestProject, ...args: Args): { title: string; body: string };
    // What the project in memory answers.
    answer?(project: TestProject, ...args: Args): Value | Promise<Value>;
    // What the call answers of what a test scripted, which may leave out what a test rarely cares for.
    shaped?(project: TestProject, answer: unknown, ...args: Args): Value;
}

type TestCalls = { [Name in Handled]?: TestCallRules<ArgsOf<Name>, ValueOf<Name>> };

const ARRANGE_GAP = 40;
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

    if (node?.kind !== kind) {
        throw new Refused('not-found', `No ${kind} ${id} in this project`);
    }

    return node.text;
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
        held: (project, options) => void project.inProject(options?.folder ?? '.'),
        answer(project, options) {
            withFiles(project, 'files.find');

            return project.findFiles(options ?? {});
        }
    },
    'files.search': {
        held: (project, _text, options) => void project.inProject(options?.folder ?? '.'),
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
            project.moveAway(path, null);

            return true;
        }
    },
    'git.status': { held: (project, options) => heldRepository(project, options) },
    'git.diff': { held: (project, _path, options) => heldRepository(project, options) },
    'git.log': { held: (project, options) => heldRepository(project, options) },
    'git.refs': { held: (project, options) => heldRepository(project, options) },
    'git.blob': { held: (project, _path, options) => heldRepository(project, options) },
    'git.compare': { held: (project, _from, _to, options) => heldRepository(project, options) },
    'git.stage': { held: (project, _paths, options) => heldRepository(project, options) },
    'git.unstage': { held: (project, _paths, options) => heldRepository(project, options) },
    'git.commit': { held: (project, _message, options) => heldRepository(project, options) },
    'git.createBranch': { held: (project, _name, options) => heldRepository(project, options) },
    'git.fetch': { held: (project, options) => heldRepository(project, options) },
    'worktrees.create': { held: (project, _branch, options) => heldRepository(project, options) },
    'canvas.nodes': {
        held: (project, options) => assertCanvas(project, options?.view),
        answer: (project, options) =>
            [...project.nodes.values()].filter((node) => options?.view === undefined || node.viewId === options.view.id).map((node) => project.info(node.id))
    },
    'canvas.ownNodes': {
        answer: (project, options) => [...project.nodes.values()].flatMap(ownNode).filter((node) => options?.type === undefined || node.type === options.type)
    },
    'canvas.createNote': {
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

            return project.addNode(
                'extension',
                project.placeOf(options),
                {
                    title: options?.title ?? defined.title,
                    extension: { id: project.id, type },
                    data: wire(options?.data ?? defined.data),
                    ...(dataVersion === undefined ? {} : { dataVersion })
                },
                defined.size
            );
        }
    },
    'canvas.update': {
        held: (_project, _node, patch) => assertNodeData(patch.data),
        answer(project, node, patch) {
            const { bounds, title, extension } = project.nodeOnCanvas(node);

            if (patch.data !== undefined && extension?.id !== project.id) {
                throw new Refused('refused', `${node.id} is no node of ${project.id}, so its data is not its to write`);
            }

            project.changeNode(node.id, {
                title: patch.title ?? title,
                bounds: { x: patch.x ?? bounds.x, y: patch.y ?? bounds.y, width: patch.width ?? bounds.width, height: patch.height ?? bounds.height },
                ...(patch.data === undefined ? {} : { data: wire(patch.data) }),
                ...(patch.dataVersion === undefined ? {} : { dataVersion: patch.dataVersion })
            });
        }
    },
    'canvas.writeNote': {
        answer(project, node, text) {
            if (project.nodeOnCanvas(node).kind !== 'note') {
                throw new Refused('refused', `${node.id} is no note`);
            }

            project.changeNode(node.id, { text });
        }
    },
    'canvas.arrange': {
        answer(project, nodes, layout) {
            const viewId = project.canvasOfNodes(nodes.map((node) => node.id));
            const placed = nodes.flatMap((node) => {
                const found = project.nodes.get(node.id);

                return found?.viewId === viewId ? [found] : [];
            });
            const first = placed[0];

            if (first === undefined) {
                throw new Refused('not-found', 'None of these nodes is on that canvas');
            }

            const columns = layout === 'row' ? placed.length : layout === 'column' ? 1 : Math.ceil(Math.sqrt(placed.length));
            const width = Math.max(...placed.map((node) => node.bounds.width));
            const height = Math.max(...placed.map((node) => node.bounds.height));
            const { x, y } = first.bounds;

            placed.forEach((node, index) => {
                project.changeNode(node.id, {
                    bounds: {
                        ...node.bounds,
                        x: x + (index % columns) * (width + ARRANGE_GAP),
                        y: y + Math.floor(index / columns) * (height + ARRANGE_GAP)
                    }
                });
            });
        }
    },
    'canvas.group': {
        answer(project, nodes) {
            const ids = nodes.map((node) => node.id);
            const group = project.addGroup(ids, project.canvasOfNodes(ids));

            if (group === null) {
                throw new Refused('refused', 'These nodes make no group on the canvas in front');
            }

            return group;
        }
    },
    'canvas.link': {
        answer(project, from, to) {
            project.nodeOnCanvas(from);
            project.nodeOnCanvas(to);
            project.addEdge(from.id, to.id);
            project.changed();
        }
    },
    'canvas.unlink': {
        answer(project, from, to) {
            project.nodeOnCanvas(from);

            const between = (one: string, other: string): number => project.edges.findIndex((edge) => edge.from === one && edge.to === other);
            const at = between(from.id, to.id) >= 0 ? between(from.id, to.id) : between(to.id, from.id);

            if (at >= 0) {
                project.edges.splice(at, 1);
                project.changed();
            }
        }
    },
    'views.createCanvas': {
        answer(project, name) {
            const view = project.addView('canvas', name);

            project.madeCanvas(view.id);

            return view;
        }
    },
    'views.rename': {
        answer(project, view, name) {
            const found = project.views.find((each) => each.id === view.id);

            if (found === undefined) {
                throw new Refused('not-found', `No view ${view.id} in this project`);
            }

            found.name = name;
            project.changed();
            project.deliver('view.changed', { view: { ...found } });
        }
    },
    'chats.list': {
        shaped(project, answer) {
            const seesStatus = project.permissions.has('agents.status');

            return (answer as Project.ChatSummary[]).map((chat) => extensionChatFor(chat, seesStatus));
        }
    },
    // A test keeps no seq of a chat, so it reads the whole thread, as a machine does for a `since` it cannot answer.
    'chats.read': { answer: (project, chat) => ({ text: threadText(project, chat.id, 'chat'), seq: 0, whole: true }) },
    'chats.send': { held: (project, chat) => project.countSend(chat.id), shaped: () => undefined },
    'agents.start': {
        answer(project, options = {}) {
            const { folder, hidden = false, provider = 'claude', title = 'Chat' } = options;

            // With a `folder`, as the machine does: a view of the project there, which in a test is only the open one.
            if (folder !== undefined && folder !== project.project?.folder) {
                throw new Refused('not-found', `No project in ${folder} on this machine`);
            }

            const place = folder !== undefined || hidden ? null : project.agentPlace(options);

            if (place === null) {
                return project.addChatView(title, provider, hidden);
            }

            const created = project.addNode('chat', place, { title, agent: { provider, status: 'running' } });

            project.chats.set(created.id, { id: created.id, title, text: '', provider, status: 'running' });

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
        async answer(project, { profile, title, cwd, near } = {}) {
            const spawn = profile === undefined ? undefined : await project.spawnOf(profile, cwd);
            const place = project.agentPlace({ near });
            const opened =
                place === null
                    ? project.addView('terminal', title ?? 'Terminal')
                    : project.addNode('terminal', place, { ...(title === undefined ? {} : { title }), ...(cwd === undefined ? {} : { path: cwd }) });

            project.terminals.push({
                id: opened.id,
                openedBy: 'extension',
                needsYou: false,
                written: [],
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
            const terminal = project.terminals.find((candidate) => candidate.id === id);
            const record = terminal === undefined ? null : { openedBy: terminal.openedBy === 'extension' ? project.id : undefined };
            const refused = terminalWriteRefusal(project.id, id, record, terminal?.needsYou === true);

            if (refused !== null) {
                throw new Refused(refused.code, refused.message);
            }

            terminal?.written.push(text);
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
    const answer = (project.answers as Record<string, ((...values: unknown[]) => unknown) | undefined>)[call];

    if (answer === undefined) {
        return undefined;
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

    held?.(project, ...args);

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

    return wire(shaped === undefined ? value : shaped(project, value, ...args));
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

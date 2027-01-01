import { ToolRefusal } from '@adecore/agents/context';
import { isWithin } from '@adecore/utils/path';
import type { ActionActor, ActionHandlers, ActionInput } from '@ruimte/actions';
import {
    freeSlug,
    isSecretReference,
    type LaunchConfig,
    type LaunchConfigEntry,
    type LaunchConfigKind,
    type LaunchConfigOverlay,
    type LaunchHeld
} from '@ruimte/contracts';
import { field, orNote } from '../agent-calls/host.ts';
import { callerWorktree } from '../agent-calls/worktree.ts';
import { MAX_SCREEN_LINES, lastLines } from '../context/context-store.ts';
import { realOfNearest } from '../disk/real-path.ts';
import type { WorktreePlace } from '../git/worktree-place.ts';
import type { LaunchHost, LaunchReading } from '../launches/agent-host.ts';
import { unheardNote } from '../launches/approval-requests.ts';
import { callerNodeKind, hostService, type ServerActionContext } from './context.ts';
import { ownWorktree } from './own-worktree.ts';

export function launchHostOf(context: ServerActionContext): LaunchHost {
    return hostService(context, 'launches', 'no-launches', 'This machine runs no launches');
}

export function launchLines(launches: readonly LaunchReading[]): string[] {
    return orNote(
        launches.map((launch) => `launch\t${field(launch.launchId)}\t${field(launch.name)}`),
        'This project has no launches; a person adds them from the launch chip in the toolbar, and launch_new adds one'
    );
}

/* A launch by its id, or by a name no other launch of the project carries; names are what a person sees, ids are what stays unique. */
export function named(launches: readonly LaunchReading[], wanted: string): LaunchReading {
    const byId = launches.find((launch) => launch.launchId === wanted);
    if (byId) {
        return byId;
    }
    const byName = launches.filter((launch) => launch.name.toLowerCase() === wanted.toLowerCase());
    if (byName.length === 1) {
        return byName[0]!;
    }
    if (byName.length > 1) {
        throw new ToolRefusal('ambiguous-launch', `${byName.length} launches are called ${wanted}; name one by its id`, launchLines(byName));
    }
    throw new ToolRefusal('unknown-launch', `This project has no launch ${wanted}`, launchLines(launches));
}

/* An agent of this machine whose node the daemon knows: a chat or a terminal, run here and given no work by another machine. */
async function nodeAgentKind(context: ServerActionContext, actor: ActionActor): Promise<'chat' | 'terminal' | null> {
    if (actor.kind !== 'agent' || context.external !== undefined || context.voice !== undefined || context.extension === true) {
        return null;
    }

    if (context.host.untrusted.node(actor.id)) {
        return null;
    }

    const kind = await callerNodeKind(context, actor.id);

    return kind === 'chat' || kind === 'terminal' ? kind : null;
}

/*
 * Why a save of this caller approves nothing, or null when it may approve what it decides. Only an agent of this machine
 * in Full access may, since it can run any command already; Codex's `auto` runs in a sandbox and a launch runs outside it.
 */
export async function saveHeldBecause(context: ServerActionContext, actor: ActionActor): Promise<string | null> {
    if ((await nodeAgentKind(context, actor)) === null) {
        return 'only an agent of this machine in Full access approves its own save';
    }

    const mode = context.host.starts.modeOf(actor.id);

    return mode === 'full-access' ? null : `you run in ${mode}, and only an agent in Full access approves its own save`;
}

/* The AI chat of this machine that asks, under which a card for a held start stands; null raises the project's card. */
async function askingChat(context: ServerActionContext, actor: ActionActor): Promise<string | null> {
    return (await nodeAgentKind(context, actor)) === 'chat' ? actor.id : null;
}

/*
 * The worktree whose launches the asking agent runs. An agent that works for another machine has none here: a yes for
 * the project's worktrees was not given to code another machine sent.
 */
async function launchPlace(context: ServerActionContext, actor: ActionActor): Promise<WorktreePlace | null> {
    return actor.kind === 'agent' && context.host.untrusted.node(actor.id) ? null : ownWorktree(context, actor);
}

/*
 * The worktree the asking agent works in, when one of these folders is outside it: a launch runs where its folder says,
 * so an agent in a worktree would else take the result for one about its own code.
 */
async function outsideWorktree(
    { host, origin, place }: ServerActionContext,
    actor: ActionActor,
    folders: readonly (string | null)[]
): Promise<{ outsideWorktree?: string }> {
    const worktree = actor.kind === 'agent' ? await callerWorktree(host, actor.id, origin ?? place) : null;

    if (worktree === null) {
        return {};
    }

    const root = await realOfNearest(worktree);
    const real = await Promise.all(folders.filter((folder) => folder !== null).map(realOfNearest));

    return real.every((folder) => isWithin(root, folder)) ? {} : { outsideWorktree: worktree };
}

/* A launch that waits on a person as an agent reads it, with the port of its worktree where the run gets one. */
export function heldLine({ launchId, command, cwd, worktreePort }: Pick<LaunchHeld, 'launchId' | 'command' | 'cwd' | 'worktreePort'>): string {
    const port = worktreePort === undefined ? '' : `\t${field(worktreePort.variable)}=${worktreePort.port}`;

    return `held\t${field(launchId)}\t${field(command)}\t${field(cwd)}${port}`;
}

async function started(context: ServerActionContext, actor: ActionActor, wanted: string, restart: boolean) {
    const host = launchHostOf(context);
    const { projectId } = context.place;
    const place = await launchPlace(context, actor);
    const launch = named(await host.list(projectId, place), wanted);
    const chatId = await askingChat(context, actor);
    const result = await host.start(projectId, launch.launchId, restart, chatId, place);
    const own = { launchId: launch.launchId, name: launch.name, kind: launch.kind, members: launch.members };
    if (result.outcome === 'held') {
        const held = (result.held ?? []).map(({ launchId, command, cwd, worktreePort }) => ({
            launchId,
            command,
            cwd,
            ...(worktreePort === undefined ? {} : { worktreePort })
        }));
        const previous = result.previous === undefined ? {} : { previous: unheardNote(launch.name, result.previous) };
        // A chat hears the person's answer, so its call is done once the card stands, as a merge's or a tunnel's is.
        if (chatId !== null && result.requestId !== undefined) {
            const outside = await outsideWorktree(
                context,
                actor,
                held.map(({ cwd }) => cwd)
            );

            return { output: { ...own, ...outside, waiting: { requestId: result.requestId, card: result.card ?? 'yours', held, ...previous } } };
        }
        const where =
            result.requestId === undefined
                ? 'too many cards already wait for a person, so none was raised'
                : "a card on the project's canvas asks them, and their answer wakes nobody";
        throw new ToolRefusal(
            'launch-held',
            `${launch.name} runs ${place === null ? '' : 'in your worktree '}only once a person approves it on this machine as it stands now; ${where}`,
            held.map(heldLine)
        );
    }
    if (result.outcome === 'busy' && result.busy) {
        const { busy } = result;
        const holder = busy.projectId === projectId ? `the launch ${busy.launchId}` : 'a launch of another project';
        const own = place === null ? null : await host.portOf(projectId, place);
        const aside =
            own === null || own.port === busy.port
                ? ''
                : `. Your worktree has port ${own.port} in ${own.variable}; a launch whose command and address read ${own.variable} runs beside the other one`;
        throw new ToolRefusal('port-busy', `Port ${busy.port} is taken by ${holder}; nothing started${aside}`);
    }
    // Read after the start, since a launch that ran already goes on where it was.
    const running = (await host.list(projectId, place)).filter(({ launchId }) => launchId === launch.launchId || launch.members.includes(launchId));
    const folders = running.flatMap(({ launchId, ranIn }) => (ranIn === null ? [] : [{ launchId, folder: ranIn }]));

    return {
        output: {
            ...own,
            folders,
            ...(await outsideWorktree(
                context,
                actor,
                folders.map(({ folder }) => folder)
            ))
        }
    };
}

type LaunchFields = Omit<ActionInput<'launch.edit'>, 'launch'>;

function refuseFor(kind: LaunchConfigKind, input: LaunchFields): void {
    const notFor: readonly (keyof LaunchFields)[] = kind === 'group' ? ['command', 'cwd', 'url', 'env'] : kind === 'task' ? ['url', 'members'] : ['members'];
    const given = notFor.find((name) => input[name] !== undefined);
    if (given !== undefined) {
        throw new ToolRefusal('wrong-kind', `A ${kind} takes no ${given}`);
    }
}

/*
 * The launch an agent's call makes: the fields it gave set over what the launch was, in place, so the
 * file keeps its key order and every field this release does not know. A variable holding a secret is
 * the person's, since an agent that set it would read what the person typed into it.
 */
function launchFrom(before: LaunchConfig, overlay: LaunchConfigOverlay | undefined, input: LaunchFields, readings: readonly LaunchReading[]): LaunchConfig {
    refuseFor(before.kind, input);
    const next: LaunchConfig = { ...before };
    if (input.name !== undefined) {
        next.name = input.name;
    }
    if (input.command !== undefined) {
        next.command = input.command;
    }
    if (input.cwd !== undefined) {
        next.cwd = input.cwd;
    }
    if (input.url !== undefined) {
        next.url = input.url;
    }
    if (input.members !== undefined) {
        next.launches = input.members.map((member) => named(readings, member).launchId);
    }
    if (input.env !== undefined) {
        const env: Record<string, string> = { ...before.env };
        for (const [variable, value] of Object.entries(input.env)) {
            if (isSecretReference(env[variable]) || isSecretReference(overlay?.env?.[variable])) {
                throw new ToolRefusal('secret-variable', `${variable} holds a secret the person keeps on this machine; only they change it`);
            }
            if (value === null) {
                delete env[variable];
            } else {
                env[variable] = value;
            }
        }
        if (Object.keys(env).length === 0) {
            delete next.env;
        } else {
            next.env = env;
        }
    }
    if (next.kind !== 'group' && !next.command?.trim()) {
        throw new ToolRefusal('command-required', `A ${next.kind} needs command: what its shell runs`);
    }
    return next;
}

/* Why the store left a launch waiting after a save in Full access. */
const STORE_HELD = {
    outside: 'it waited on a person before your save (a pull, a hand edit or an import changed it), and your save did not decide what it runs',
    group: 'a group is approved only once every launch it starts is'
} as const;

async function save(context: ServerActionContext, actor: ActionActor, launch: LaunchConfig, shared: boolean, expected: LaunchConfigEntry | null) {
    const host = launchHostOf(context);
    const because = await saveHeldBecause(context, actor);
    const saved = await host.save(context.place.projectId, launch, shared, { approve: because === null, expected });
    const reason = saved.held === null ? (because ?? STORE_HELD.outside) : STORE_HELD[saved.held];
    const heldBecause = saved.approval === 'held' ? reason : null;

    return {
        output: { launchId: launch.id, name: launch.name, kind: launch.kind, shared, approval: saved.approval, worktrees: saved.worktrees, heldBecause }
    };
}

export const launchActions: ActionHandlers<ServerActionContext> = {
    'launch.create': async ({ name, kind, shared, ...input }, { context, actor }) => {
        const host = launchHostOf(context);
        const { projectId } = context.place;
        const entries = await host.entries(projectId);
        const id = freeSlug(name, 'launch', new Set(entries.map((entry) => entry.id)));
        const launch = launchFrom({ id, name, kind }, undefined, input, await host.list(projectId));
        return save(context, actor, launch, shared ?? false, null);
    },
    'launch.edit': async ({ launch: wanted, ...input }, { context, actor }) => {
        const host = launchHostOf(context);
        const { projectId } = context.place;
        const readings = await host.list(projectId);
        const { launchId } = named(readings, wanted);
        const entry = (await host.entries(projectId)).find((candidate) => candidate.id === launchId);
        if (entry === undefined) {
            throw new ToolRefusal('unknown-launch', `This project has no launch ${wanted}`, launchLines(readings));
        }
        const { shared, overlay, ...before } = entry;
        const launch = launchFrom(before, overlay, input, readings);
        return save(context, actor, launch, shared, entry);
    },
    'launch.list': async (_input, { context, actor }) => {
        const host = launchHostOf(context);
        const { projectId } = context.place;
        const place = await launchPlace(context, actor);
        const launches = await host.list(projectId, place);
        const failures = await host.failures(projectId);
        const port = place === null ? null : await host.portOf(projectId, place);

        return {
            output: {
                ...(failures.length === 0 ? {} : { failures }),
                ...(place === null ? {} : { ownWorktree: { path: place.path, port } }),
                launches: launches.map((launch) => ({
                    launchId: launch.launchId,
                    name: launch.name,
                    kind: launch.kind,
                    state: launch.status?.state ?? null,
                    exitCode: launch.status?.exitCode ?? null,
                    approved: launch.approved,
                    port: launch.port,
                    url: launch.url,
                    members: launch.members,
                    source: launch.source,
                    worktree: launch.status?.worktree ?? null
                })),
                ...(await outsideWorktree(
                    context,
                    actor,
                    launches.map((launch) => launch.cwd)
                ))
            }
        };
    },
    'launch.read': async ({ launch: wanted, tail }, { context, actor }) => {
        const host = launchHostOf(context);
        const { projectId } = context.place;
        const place = await launchPlace(context, actor);
        const launches = await host.list(projectId, place);
        const launch = named(launches, wanted);
        if (launch.kind === 'group') {
            throw new ToolRefusal(
                'launch-group',
                `${launch.name} is a group and has no output of its own; read one of the launches it starts`,
                launchLines(launches.filter((candidate) => launch.members.includes(candidate.launchId)))
            );
        }
        const text = await host.text(projectId, launch.launchId, place);
        // The screen cap stays the ceiling, as for a terminal a person linked.
        const shown = text === null ? null : lastLines(text, Math.min(tail ?? MAX_SCREEN_LINES, MAX_SCREEN_LINES));
        return {
            output: {
                launchId: launch.launchId,
                name: launch.name,
                text: shown,
                worktree: launch.status?.worktree ?? null,
                ...(await outsideWorktree(context, actor, [launch.ranIn]))
            }
        };
    },
    'launch.start': ({ launch }, { context, actor }) => started(context, actor, launch, false),
    'launch.restart': ({ launch }, { context, actor }) => started(context, actor, launch, true),
    'launch.stop': async ({ launch: wanted }, { context, actor }) => {
        const host = launchHostOf(context);
        const { projectId } = context.place;
        const place = await launchPlace(context, actor);
        const launch = named(await host.list(projectId, place), wanted);
        if (!launch.approved) {
            throw new ToolRefusal(
                'launch-held',
                `${launch.name} is stopped only once it is approved on this machine as it stands now; launch_control start asks a person on a card`
            );
        }
        return {
            output: {
                launchId: launch.launchId,
                name: launch.name,
                stopping: await host.stop(projectId, launch.launchId, actor.kind === 'agent' ? (place?.path ?? null) : undefined)
            }
        };
    }
};

import { ChatUiRefusal, type ChatUiHost } from '@adecore/agents/chat';
import type { UiLinkTarget } from '@adecore/intelligent-ui/links';
import {
    chatActivity,
    totalTokensOf,
    type ChatInfo,
    type ChatUiLinkReading,
    type ProjectSummary,
    type RoutineEntry,
    type RoutineRunState,
    type SessionInfo,
    type UsageLimitsSnapshot,
    type UsageSummaryPayload,
    type UsageSummaryResult
} from '@ruimte/contracts';
import { z } from 'zod';
import type { ReachableProject } from '../agent-calls/reach.ts';
import { ruimteUiSources, type UiSourceHosts } from '../chat/ui-sources.ts';
import { HOME_MAX_CHECKOUTS, HOME_MAX_PULLS, HOME_MAX_ROWS, HOME_ROWS, HOME_SOURCE_ARGS, type HomeSourceName } from '../context/ui-source-args.ts';
import { HostError, type HostCheckout } from '../hosts/provider.ts';
import type { HostRegistry } from '../hosts/registry.ts';
import type { ShownChanges } from '../hosts/shown-changes.ts';
import type { ProjectIndex } from '../projects/project-index.ts';
import { scheduleText } from '../routines/routine-words.ts';
import { pickedItems, type Feeds } from './feeds.ts';

/* A code host counts its calls by the hour, and the git panel keeps its answers this long as well. */
const HOST_KEEP_MS = 30_000;

/* What the sources read, each narrow so a test stands in for it. */
export interface HomeSourceHosts {
    index: Pick<ProjectIndex, 'locate' | 'shows' | 'titleFor'>;
    /* Every project this machine knows, the closed ones and Chats among them. */
    projects(): Promise<Pick<ProjectSummary, 'projectId' | 'name' | 'lastOpenedAt' | 'closedAt' | 'scratch'>[]>;
    chats(): ChatInfo[];
    terminals(): SessionInfo[];
    routines(): Promise<RoutineEntry[]>;
    /* Whether a project is Chats, whose routines belong to no project a card can name. */
    isChats(projectId: string): boolean;
    hosts: Pick<HostRegistry, 'checkouts' | 'providerOf'>;
    shownChanges: Pick<ShownChanges, 'branches'>;
    worktreePaths(folder: string): Promise<string[]>;
    limits(): UsageLimitsSnapshot;
    usage(period: UsageSummaryPayload): Promise<UsageSummaryResult>;
    feeds: Pick<Feeds, 'read'>;
    nameOfCli(kind: UsageLimitsSnapshot['providers'][number]['kind']): string;
    now(): number;
    timeZone(): string;
}

export interface HomeSource {
    args: z.ZodType;
    result: z.ZodType;
    /* How long a reading answers whoever asks after it, for a source that costs more than the rest. */
    keepMs?: number;
    /*
     * `project` is the one the card names; null for a card about none. `open` is every project open as the reading was
     * asked for. A source looks into those alone and never asks again, since the reading is kept under them.
     */
    read(args: Record<string, unknown>, project: ReachableProject | null, open: readonly ReachableProject[], signal: AbortSignal): Promise<unknown>;
}

type AgentState = z.infer<typeof HOME_ROWS.agents>['state'];

const AGENT_ORDER: readonly AgentState[] = HOME_ROWS.agents.shape.state.options;

function chatState(info: ChatInfo): AgentState {
    const activity = chatActivity(info);

    if (activity === 'waiting') {
        return 'waiting';
    }

    if (activity !== 'settled') {
        return 'working';
    }

    return info.failure === undefined && info.limit === undefined ? 'idle' : 'failed';
}

function terminalState(status: string): AgentState {
    return status === 'needs-you' ? 'waiting' : status === 'running' ? 'working' : status === 'error' ? 'failed' : 'idle';
}

/* A run that is not over, also while it waits on a person. */
const GOING: ReadonlySet<RoutineRunState> = new Set(['starting', 'running', 'needs-you']);

/* The day a moment falls on in a zone, as `YYYY-MM-DD`. */
function dayIn(timeZone: string, at: number): string {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
            .formatToParts(at)
            .map(({ type, value }) => [type, value])
    );

    return `${parts.year}-${parts.month}-${parts.day}`;
}

/* The day so many days before one, both as `YYYY-MM-DD`. A day of a zone may last 23 or 25 hours, so this counts days and no hours. */
function daysBefore(day: string, days: number): string {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - days);

    return date.toISOString().slice(0, 10);
}

/* A moment as a card prints it, in the time zone of the machine: the time alone today, with the day otherwise. */
function momentText(timeZone: string, now: number, at: number): string {
    const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);

    return dayIn(timeZone, at) === dayIn(timeZone, now)
        ? time
        : `${new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' }).format(at)}, ${time}`;
}

/*
 * The sources that look across the open projects, and the feeds of the web. Every reading goes to a person's client and to nobody else:
 * no tool prints one, so a card is no way for its agent to look into a project it may not reach.
 */
function overviewSources(hosts: HomeSourceHosts): Record<Exclude<HomeSourceName, 'git.status' | 'git.log' | 'launch.status'>, HomeSource> {
    /* The projects a query is about: the one it names, or all of them. */
    const projectsFor = (args: Record<string, unknown>, open: readonly ReachableProject[]): readonly ReachableProject[] =>
        args.project === null ? open : open.filter((project) => project.projectId === args.project);

    const words = (at: number | null | undefined): string | null => (at == null ? null : momentText(hosts.timeZone(), hosts.now(), at));
    const stamp = (at: number | null | undefined): string | null => (at == null ? null : new Date(at).toISOString());

    /* What agents used over the last so many days, today included, and the first of those days. */
    const usageOver = async (days: number): Promise<{ from: string; summary: UsageSummaryResult }> => {
        const timeZone = hosts.timeZone();
        const to = dayIn(timeZone, hosts.now());
        const from = daysBefore(to, days - 1);

        return { from, summary: await hosts.usage({ from, to, resolution: 'day', timeZone }) };
    };

    return {
        projects: {
            args: HOME_SOURCE_ARGS.projects,
            result: z.array(HOME_ROWS.projects),
            read: async (args) => {
                const { state: wanted, days } = HOME_SOURCE_ARGS.projects.parse(args);
                const [known, period] = await Promise.all([hosts.projects(), days === null ? null : usageOver(days)]);
                const used = new Set(period?.summary.projects.map(({ projectId }) => projectId));

                // A project stays open for days, so the work of its agents counts beside the day it was opened.
                const worked = ({ projectId, lastOpenedAt }: (typeof known)[number]): boolean =>
                    period === null || used.has(projectId) || dayIn(hosts.timeZone(), lastOpenedAt) >= period.from;

                return known
                    .filter((project) => project.scratch !== true && worked(project))
                    .map(({ closedAt, ...project }) => ({ ...project, state: closedAt == null ? ('open' as const) : ('closed' as const) }))
                    .filter(({ state }) => wanted === 'all' || wanted === state)
                    .sort((left, right) => right.lastOpenedAt - left.lastOpenedAt)
                    .slice(0, HOME_MAX_ROWS)
                    .map(({ projectId, name, state, lastOpenedAt }) => ({
                        projectId,
                        project: name,
                        state,
                        opened: momentText(hosts.timeZone(), hosts.now(), lastOpenedAt),
                        openedAt: new Date(lastOpenedAt).toISOString()
                    }));
            }
        },
        agents: {
            args: HOME_SOURCE_ARGS.agents,
            result: z.array(HOME_ROWS.agents),
            read: async (args, _project, open) => {
                const projects = new Map(projectsFor(args, open).map((project) => [project.projectId, project]));
                const found = [
                    ...hosts
                        .chats()
                        .map((info) => ({ id: info.chatId, kind: 'chat' as const, cli: info.provider, state: chatState(info), named: info.suggestedTitle })),
                    ...hosts.terminals().flatMap(({ sessionId, agent }) =>
                        agent == null || !agent.live
                            ? []
                            : [
                                  {
                                      id: sessionId,
                                      kind: 'terminal' as const,
                                      cli: agent.kind,
                                      state: terminalState(agent.status),
                                      named: agent.suggestedTitle
                                  }
                              ]
                    )
                ];
                const rows = found.flatMap(({ named, ...agent }) => {
                    const project = projects.get(hosts.index.locate(agent.id)?.projectId ?? '');

                    // What works out of sight, such as the agent of a task, has nothing to open.
                    if (project === undefined || !hosts.index.shows(agent.id) || (args.state !== 'all' && args.state !== agent.state)) {
                        return [];
                    }

                    return [{ ...agent, projectId: project.projectId, project: project.name, title: hosts.index.titleFor(agent.id) || named || 'Untitled' }];
                });

                return rows
                    .sort((left, right) => AGENT_ORDER.indexOf(left.state) - AGENT_ORDER.indexOf(right.state) || left.title.localeCompare(right.title))
                    .slice(0, HOME_MAX_ROWS);
            }
        },
        routines: {
            args: HOME_SOURCE_ARGS.routines,
            result: z.array(HOME_ROWS.routines),
            read: async (args, _project, open) => {
                const projects = new Set(projectsFor(args, open).map((project) => project.projectId));
                // Chats is no open project, but a list of every routine without the ones there would look complete.
                const entries = (await hosts.routines()).filter(
                    ({ projectId }) => projects.has(projectId) || (args.project === null && hosts.isChats(projectId))
                );

                return entries
                    .sort((left, right) => (left.next ?? Infinity) - (right.next ?? Infinity) || 0)
                    .slice(0, HOME_MAX_ROWS)
                    .map(({ routine, projectId, projectName, local, approved, next, runs }) => ({
                        projectId,
                        project: projectName,
                        id: routine.id,
                        title: routine.title,
                        schedule: scheduleText(routine.schedule),
                        at: stamp(next) ?? scheduleText(routine.schedule),
                        state: runs[0] !== undefined && GOING.has(runs[0].state) ? 'running' : local.pausedAt === undefined ? 'planned' : 'paused',
                        paused: local.pausedAt !== undefined,
                        approved,
                        next: words(next),
                        nextAt: stamp(next),
                        last: words(runs[0]?.at),
                        lastAt: stamp(runs[0]?.at),
                        lastState: runs[0]?.state ?? null
                    }));
            }
        },
        pulls: {
            args: HOME_SOURCE_ARGS.pulls,
            result: z.array(HOME_ROWS.pulls),
            keepMs: HOST_KEEP_MS,
            read: async (args, _project, open) => {
                const projects = projectsFor(args, open);
                const found = (
                    await Promise.all(projects.map(async (project) => (await hosts.hosts.checkouts(project.folder)).map((checkout) => ({ checkout, project }))))
                ).flat();
                const repositoryOf = ({ provider, locator }: HostCheckout): string => `${provider}:${locator}`.toLowerCase();
                const seen = new Set<string>();

                const checkouts = found
                    .filter(({ checkout }) => {
                        const repository = repositoryOf(checkout);
                        const first = !seen.has(repository);
                        seen.add(repository);

                        return first;
                    })
                    .slice(0, HOME_MAX_CHECKOUTS);

                const providers = [...new Set(checkouts.map(({ checkout }) => checkout.provider))];
                // One search for every repository at once, since a code host counts the calls.
                const answers = await Promise.allSettled(
                    providers.map(async (provider) => {
                        const group = checkouts.filter(({ checkout }) => checkout.provider === provider);
                        const { items } = await hosts.hosts.providerOf(group[0]!.checkout).changes(
                            group.map(({ checkout }) => checkout),
                            { state: 'open', limit: HOME_MAX_PULLS, ...(args.mine === true ? { mine: true } : {}) }
                        );

                        return items.flatMap(({ ref, number, title, draft, author, url, updatedAt }) => {
                            const repository = ref.slice(0, ref.lastIndexOf('#')).toLowerCase();
                            const owner = group.find(({ checkout }) => repositoryOf(checkout) === repository);

                            return owner === undefined
                                ? []
                                : [{ projectId: owner.project.projectId, project: owner.project.name, ref, number, title, draft, author, url, updatedAt }];
                        });
                    })
                );

                const read = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []));
                const failed = answers.find((answer) => answer.status === 'rejected');

                // One host that does not answer leaves out its own changes only.
                if (read.length === 0 && failed !== undefined) {
                    throw failed.reason;
                }

                return read
                    .flat()
                    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
                    .slice(0, HOME_MAX_ROWS);
            }
        },
        ci: {
            args: HOME_SOURCE_ARGS.ci,
            result: z.array(HOME_ROWS.ci),
            keepMs: HOST_KEEP_MS,
            read: async (args, _project, open) => {
                const places = new Map<string, ReachableProject>();

                for (const project of projectsFor(args, open)) {
                    const [checkouts, worktrees] = await Promise.all([hosts.hosts.checkouts(project.folder), hosts.worktreePaths(project.folder)]);

                    // A folder without a repository on a code host has no worktree with one either.
                    for (const path of checkouts.length === 0 ? [] : [...checkouts.map((checkout) => checkout.path), ...worktrees]) {
                        places.set(path, project);
                    }
                }

                if (places.size === 0) {
                    return [];
                }

                const { branches, unreachable } = await hosts.shownChanges.branches([...places.keys()].slice(0, HOME_MAX_CHECKOUTS), false);
                const rows = new Map<string, z.infer<typeof HOME_ROWS.ci>>();

                for (const { cwd, change } of branches) {
                    const project = places.get(cwd);

                    if (change === undefined || change.state !== 'open' || project === undefined || rows.has(change.ref)) {
                        continue;
                    }

                    const { failure: failed, pending: running, success: passed } = change.checks;
                    rows.set(change.ref, {
                        projectId: project.projectId,
                        project: project.name,
                        ref: change.ref,
                        number: change.number,
                        title: change.title,
                        url: change.url,
                        state: failed > 0 ? 'failed' : running > 0 ? 'running' : passed > 0 ? 'passed' : 'none',
                        failed,
                        running,
                        passed
                    });
                }

                if (rows.size === 0 && unreachable !== undefined) {
                    throw new HostError(unreachable, 'The code host could not be read.');
                }

                return [...rows.values()].slice(0, HOME_MAX_ROWS);
            }
        },
        'usage.limits': {
            args: HOME_SOURCE_ARGS['usage.limits'],
            result: z.array(HOME_ROWS['usage.limits']),
            read: async () =>
                hosts
                    .limits()
                    .providers.flatMap(({ kind, account, plan, windows }) =>
                        windows.map((window) => ({
                            cli: hosts.nameOfCli(kind),
                            account: account?.label ?? null,
                            plan,
                            window: window.label,
                            kind: window.kind,
                            used: Math.round(window.used * 100),
                            resets: words(window.resetsAt),
                            resetsAt: stamp(window.resetsAt)
                        }))
                    )
                    .slice(0, HOME_MAX_ROWS)
        },
        feed: {
            args: HOME_SOURCE_ARGS.feed,
            result: z.array(HOME_ROWS.feed),
            read: async (args) => {
                const { url, limit, ...pick } = HOME_SOURCE_ARGS.feed.parse(args);

                return pickedItems(await hosts.feeds.read(url), pick).slice(0, limit);
            }
        },
        'usage.tokens': {
            args: HOME_SOURCE_ARGS['usage.tokens'],
            result: z.array(HOME_ROWS['usage.tokens']),
            read: async (args, _project, open) => {
                const projects = new Map(projectsFor(args, open).map((project) => [project.projectId, project.name]));
                const { summary } = await usageOver(Number(args.days));

                return summary.projects
                    .flatMap(({ projectId, totals, costUsd, sessions }) => {
                        const project = projectId === null ? undefined : projects.get(projectId);

                        return projectId === null || project === undefined
                            ? []
                            : [{ projectId, project, tokens: totalTokensOf(totals), costUsd: Math.round(costUsd * 100) / 100, sessions: sessions ?? 0 }];
                    })
                    .sort((left, right) => right.tokens - left.tokens)
                    .slice(0, HOME_MAX_ROWS);
            }
        }
    };
}

/* The chat sources and links see a card as a chat that stands in the folder of the project the card names. */
function standIn(project: ReachableProject): ChatInfo {
    return { chatId: project.projectId, cwd: project.folder } as ChatInfo;
}

/*
 * The sources of a block in a chat and the way it resolves a link, read in the project a card names. The hosts look
 * the chat up at every step, so `place` answers for a project instead; a card reads no database and has no tasks.
 */
export function projectUi(ui: UiSourceHosts, folderOf: (projectId: string) => string | null): ChatUiHost {
    return ruimteUiSources({
        ...ui,
        place: (projectId) => {
            const folder = folderOf(projectId);

            return folder === null ? null : { projectId, folder };
        },
        tasks: () => [],
        databases: () => ({
            captureUiAccess: async () => [],
            authorizeUiRead: () => Promise.reject(new ChatUiRefusal('source-unregistered', 'A card on Home reads no database.')),
            query: () => Promise.reject(new ChatUiRefusal('source-unregistered', 'A card on Home reads no database.'))
        })
    });
}

/* Resolves a link of a card: a node or view in any open project, anything else in the project the card names. */
export function homeLinks(
    ui: ChatUiHost,
    nodeOf: UiSourceHosts['node'],
    openProjects: () => Promise<ReachableProject[]>
): (project: ReachableProject | null, target: UiLinkTarget) => Promise<ChatUiLinkReading> {
    return async (project, target) => {
        if (target.type === 'Node') {
            const node = nodeOf(target.id);

            if (node === null || !(await openProjects()).some((open) => open.projectId === node.projectId)) {
                throw new ChatUiRefusal('target-unavailable', 'This is in no project that is open here.');
            }

            return node.hidden
                ? { state: 'plain', label: node.title, reason: 'This agent works in the background and has nothing to open.' }
                : { state: 'chip', projectId: node.projectId, target, label: node.title, viewId: node.canvasId ?? undefined };
        }

        if (project === null) {
            throw new ChatUiRefusal('project-required', 'This card names no project to look in.');
        }

        const info = standIn(project);

        return await ui.link!(info, await ui.capture(info), target);
    };
}

function projectSource(ui: ChatUiHost, name: 'git.status' | 'git.log' | 'launch.status'): HomeSource {
    const source = ui.sources[name]!;

    return {
        args: source.args,
        result: source.result,
        read: async (args, project, _open, signal) => {
            if (project === null) {
                throw new ChatUiRefusal('project-required', 'This card names no project to read.');
            }

            const info = standIn(project);
            const access = await ui.capture(info);
            const checked = args as Parameters<typeof source.authorize>[2];
            await source.authorize(info, access, checked);

            return await source.read(info, checked, signal, access);
        }
    };
}

export function homeSources(hosts: HomeSourceHosts, ui: ChatUiHost): Record<HomeSourceName, HomeSource> {
    return {
        ...overviewSources(hosts),
        'git.status': projectSource(ui, 'git.status'),
        'git.log': projectSource(ui, 'git.log'),
        'launch.status': projectSource(ui, 'launch.status')
    };
}

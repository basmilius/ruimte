import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import type { LaunchApproval, LaunchHeld, LaunchStartResult } from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import { errorText } from '../error-text.ts';
import type { WorktreePlace } from '../git/worktree-place.ts';
import type { WorktreePort } from '../git/worktree-ports.ts';
import { MAX_CARDS, MAX_CARDS_PER_CHAT, type ProposalChats, type ProposalWake } from '../proposal-cards.ts';
import { realTimers, type Timers } from '../timers.ts';
import { exitedChatOf, type SessionEvent, type SessionSink } from '../wire.ts';
import { launchDigest, launchHeldOf, sourceWaitingOf, startedMembersOf, type ResolvedLaunch } from './store.ts';

/* A card about a command this machine would run is decided on now; whoever still wants the launch starts it again. */
export const LAUNCH_APPROVAL_CARD_MS = 60 * 60_000;

/* The cards of a project nobody but its own canvases shows, so one project cannot fill the machine's share. */
export const MAX_PROJECT_CARDS = 20;

const MAX_UNHEARD = 500;

/* A launch a start runs, and what it runs, as the card read it; a yes starts exactly these. */
export interface LaunchPart {
    launchId: string;
    digest: string;
}

/* A start the runner held because a launch it runs waits on a person's approval. */
export interface HeldStart {
    projectId: string;
    launchId: string;
    name: string;
    restart: boolean;
    /* The AI chat of this machine whose start it is; null for a person, the project opening, or an agent with no chat of its own. */
    chatId: string | null;
    /* The worktree of the agent that asked, where its launches run; null for the project folder. */
    place: WorktreePlace | null;
    /* The port that worktree gives its launches; null for the project folder, and for a project that gives none. */
    port: WorktreePort | null;
    /* Every launch the start runs: the launch, or every launch of a group, approved ones too; the card asks about those that wait. */
    members: readonly ResolvedLaunch[];
    /* How many launches of their source wait, when those that wait all come from one. */
    sourceWaiting?: number;
}

/* A start whose `approve` was the person's yes: what it came to, or null when it approved nothing after all. */
type StartAnswered = (outcome: { started: LaunchStartResult; restart: boolean } | { failed: string } | null) => void;

/* What the runner tells the cards: a held start, a start that approves by itself, and a project whose launches ended with it. */
export interface LaunchHolds {
    /* The id of the card that asks the person, or null when none could be raised. */
    held(start: HeldStart): string | null;
    /* Null when no card asks exactly what this start approves. */
    answeredByStart(projectId: string, launchId: string, members: readonly ResolvedLaunch[]): StartAnswered | null;
    ended(projectId: string): void;
}

interface ApprovalProjects {
    /* From the first step of closing, before the launches end with the project. */
    isClosing(projectId: string): boolean;
}

interface ApprovalLaunches {
    approveTogether(
        projectId: string,
        select: (all: readonly ResolvedLaunch[]) => readonly ResolvedLaunch[] | null,
        place: WorktreePlace | null
    ): Promise<boolean>;
    resolveAll(projectId: string, place: WorktreePlace | null): Promise<ResolvedLaunch[]>;
}

export interface ApprovalStartOptions {
    actor: 'person';
    place: WorktreePlace | null;
    /* What the card verified; a start that finds anything else starts nothing. */
    expect: readonly LaunchPart[];
}

/* A person's start, as the runner makes it once the card said yes. */
interface ApprovalStarts {
    start(projectId: string, launchId: string, options: ApprovalStartOptions): Promise<LaunchStartResult>;
    restart(projectId: string, launchId: string, options: ApprovalStartOptions): Promise<LaunchStartResult>;
}

interface LaunchApprovalRequestsOptions {
    launches: ApprovalLaunches;
    projects: ApprovalProjects;
    starts: ApprovalStarts;
    chats: ProposalChats;
    /* Owes a chat a turn with a person's answer (`deliver-answer`). */
    answered(chatId: string, wake: ProposalWake): void;
    now?: () => number;
    timers?: Timers;
}

interface LaunchApproveOutcome {
    accepted: boolean;
    start?: LaunchStartResult;
    failed?: string;
}

/* How a card ended that told its chats nothing, which the next `launch_control` of the same launch hears once. */
export type UnheardOutcome = 'expired' | 'changed' | 'closed' | 'gone';

interface Pending {
    card: Omit<LaunchApproval, 'chatId' | 'changed'>;
    /* The chat the card stands under, held at `needs-you` while it does; null for a card of the project. */
    owner: string | null;
    /* Whether the launch is a group, whose members the card keeps in `parts`. */
    group: boolean;
    place: WorktreePlace | null;
    /* Every launch the start runs and what each runs, approved ones too; a yes approves those that wait and starts all of them. */
    parts: readonly LaunchPart[];
    /* Every chat that asked for this launch while the card stood, which a person's answer wakes. */
    waking: Set<string>;
    changed: boolean;
    answering: boolean;
    /* The opening of the project the card was raised in; a card of an earlier opening approves and starts nothing. */
    opening: number;
    cancelExpiry: () => void;
}

interface CardPlace {
    projectId: string;
    launchId: string;
    worktree?: string;
}

function keyOf({ projectId, launchId, worktree }: CardPlace): string {
    return JSON.stringify([projectId, launchId, worktree ?? null]);
}

function unheardKeyOf(chatId: string, { projectId, launchId, worktree }: CardPlace): string {
    return JSON.stringify([chatId, projectId, launchId, worktree ?? null]);
}

/* The worktree a start runs in, when at least one of its launches has a place there. */
export function worktreeOf(members: readonly ResolvedLaunch[]): { worktree?: string } {
    const worktree = members.find((member) => member.worktree !== undefined)?.worktree;

    return worktree === undefined ? {} : { worktree };
}

function holdKeyOf(requestId: string): string {
    return `launch-approval:${requestId}`;
}

function heldOf({ members, port }: Pick<HeldStart, 'members' | 'port'>): LaunchHeld[] {
    return members.filter((member) => !member.approved).map((member) => launchHeldOf(member, port));
}

export function partsOf(members: readonly ResolvedLaunch[]): LaunchPart[] {
    return members.map((member) => ({ launchId: member.launch.id, digest: launchDigest(member) }));
}

export function sameParts(left: readonly LaunchPart[], right: readonly LaunchPart[]): boolean {
    return left.length === right.length && left.every((part, i) => part.launchId === right[i]!.launchId && part.digest === right[i]!.digest);
}

/*
 * What a launch runs now, as a card compares it: the launch itself, or each member of a group in order. Null once the
 * launch is gone, or no longer what the card stood for (a group became a launch of its own, or the other way round).
 */
function currentMembers(pending: Pick<Pending, 'card' | 'group'>, all: readonly ResolvedLaunch[]): ResolvedLaunch[] | null {
    const launch = all.find((entry) => entry.launch.id === pending.card.launchId);

    if (launch === undefined || (launch.launch.kind === 'group') !== pending.group) {
        return null;
    }

    return startedMembersOf(launch, all);
}

function changedError(name: string): CodedError<string> {
    return new CodedError(
        'launch-changed',
        `What ${name} runs changed since this card asked, so it stays unapproved and nothing started. Start it again to read what it runs now.`
    );
}

function closedError(name: string): CodedError<string> {
    return new CodedError('launch-closed', `The project of ${name} closed, so nothing started.`);
}

/* The turn that tells a chat how the person answered the card about the launch it asked to start. */
function launchApprovalWake(
    name: string,
    outcome: { declined: true } | { elsewhere: true } | { started: LaunchStartResult; restart: boolean } | { failed: string }
): ProposalWake {
    if ('declined' in outcome) {
        return {
            text: `Not now: the person did not approve ${name}, and nothing started. Ask again with launch_control only once they want it to run.`,
            label: 'Launch: not now'
        };
    }

    if ('elsewhere' in outcome) {
        return {
            text: `Approved: ${name} was approved on this machine outside its card, as the card showed it. The card started nothing; launch_list shows whether it ran since, and launch_control starts it.`,
            label: 'Launch: approved'
        };
    }

    if ('failed' in outcome) {
        return { text: `Approved: ${name}, as the card showed it, but starting it failed: ${outcome.failed}`, label: 'Launch: approved' };
    }

    const { started } = outcome;

    if (started.outcome === 'busy' && started.busy !== undefined) {
        return {
            text: `Approved: ${name}, as the card showed it, but it did not start: port ${started.busy.port} is taken by another launch, and the person decides which gives way.`,
            label: 'Launch: approved'
        };
    }

    if (started.outcome === 'held') {
        const next =
            started.requestId === undefined
                ? 'too many cards already wait for a new one, so ask again later with launch_control'
                : 'a new card asks the person; their answer wakes you';

        return {
            text: `Approved: ${name}, as the card showed it, but what it runs changed again before it started, so nothing started. Next, ${next}.`,
            label: 'Launch: approved'
        };
    }

    const went = outcome.restart ? 'it restarted' : 'it started, unless it ran already: then it still runs what it ran before, until a restart';

    return {
        text: `Approved: ${name}, as the card showed it, and ${went}. launch_list shows whether it came up.`,
        label: 'Launch: approved'
    };
}

/* What an agent hears of its last card of a launch that ended without waking it, on its next `launch_control` of that launch. */
export function unheardNote(name: string, outcome: UnheardOutcome): string {
    switch (outcome) {
        case 'expired':
            return `Your last card for ${name} went unanswered for an hour, so nothing started`;
        case 'changed':
            return `Your last card for ${name} went because what it runs changed after it asked, so nothing started`;
        case 'closed':
            return `Your last card for ${name} went when its project closed, so nothing started`;
        case 'gone':
            return `Your last card for ${name} went with the launch, which was removed`;
    }
}

/*
 * The cards in which a held start asks a person to approve a launch, one per launch of a project and worktree. A yes approves and
 * starts exactly what the card shows, or nothing. A person's answer wakes every chat that asked, once; a card that ended
 * without one wakes nobody, and such a chat hears how it ended at its next `launch_control`. The rules are in `CLAUDE.md`.
 */
export class LaunchApprovalRequests implements LaunchHolds {
    private readonly launches: ApprovalLaunches;
    private readonly projects: ApprovalProjects;
    private readonly starts: ApprovalStarts;
    private readonly chats: ProposalChats;
    private readonly answered: (chatId: string, wake: ProposalWake) => void;
    private readonly now: () => number;
    private readonly timers: Timers;
    private readonly sinks = new ClientSinks();
    private readonly pending = new Map<string, Pending>();
    /* Cards a person said yes to whose start is under way: their chats are woken once it ends, unless they went meanwhile. */
    private readonly starting = new Set<Pending>();
    /* The chats of a card whose start held again, for the card that start raises, by the card's key. */
    private readonly carried = new Map<string, Set<string>>();
    /* By project, how many times its launches ended with its last client, so a card of an earlier opening is known as such. */
    private readonly openings = new Map<string, number>();
    private readonly unheard = new Map<string, UnheardOutcome>();

    constructor(options: LaunchApprovalRequestsOptions) {
        this.launches = options.launches;
        this.projects = options.projects;
        this.starts = options.starts;
        this.chats = options.chats;
        this.answered = options.answered;
        this.now = options.now ?? Date.now;
        this.timers = options.timers ?? realTimers;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    held(start: HeldStart): string | null {
        // The project may still be closing after its launches ended, and nothing would take a card raised now down.
        if (this.projects.isClosing(start.projectId)) {
            return null;
        }

        const where = worktreeOf(start.members);
        const key = keyOf({ projectId: start.projectId, launchId: start.launchId, ...where });
        const standing = this.pending.get(key);
        const parts = partsOf(start.members);

        // A person is answering it now, and the start their yes makes is the one this ask wanted.
        if (standing?.answering === true) {
            this.wakeLater(standing, start.chatId);

            return standing.card.requestId;
        }

        // One that now has to restart asks anew, so a yes on its way never restarts what the card said it would start.
        const restarts = start.restart && standing?.card.restart === false;

        if (standing !== undefined && !standing.changed && !restarts && sameParts(standing.parts, parts)) {
            this.join(standing, start);

            return standing.card.requestId;
        }

        // A card of the project stays one: it shows where the person who asked looks, whoever asks after.
        const owner = standing === undefined || start.chatId === null ? start.chatId : standing.owner;

        if (this.limitReached(start.projectId, owner, standing)) {
            return null;
        }

        const now = this.now();
        const pending: Pending = {
            card: {
                requestId: randomUUID(),
                projectId: start.projectId,
                launchId: start.launchId,
                name: start.name,
                held: heldOf(start),
                ...(start.sourceWaiting === undefined ? {} : { sourceWaiting: start.sourceWaiting }),
                restart: start.restart || standing?.card.restart === true,
                ...where,
                createdAt: now,
                expiresAt: now + LAUNCH_APPROVAL_CARD_MS
            },
            owner,
            group: start.members.length !== 1 || start.members[0]!.launch.id !== start.launchId,
            place: where.worktree === undefined ? null : start.place,
            parts,
            waking: new Set([...(standing?.waking ?? []), ...(this.carried.get(key) ?? [])]),
            changed: false,
            answering: false,
            opening: this.openingOf(start.projectId),
            cancelExpiry: () => undefined
        };

        this.wakeLater(pending, start.chatId);

        // The new card holds the chat before the one it replaces lets go, so the chat never reads as free in between.
        if (owner !== null) {
            this.chats.hold(owner, holdKeyOf(pending.card.requestId));
        }

        // A yes already on its way for the old id answers false instead of approving what the person never read.
        if (standing !== undefined) {
            this.close(standing);
        }

        pending.cancelExpiry = this.expireLater(pending);
        this.pending.set(key, pending);
        this.publish();

        return pending.card.requestId;
    }

    list(): LaunchApproval[] {
        return [...this.pending.values()]
            .map((pending) => ({ ...pending.card, ...(pending.owner === null ? {} : { chatId: pending.owner }), changed: pending.changed }))
            .sort((left, right) => left.createdAt - right.createdAt);
    }

    /* Under which chat a standing card asks, null for a card of the project; undefined once it is gone. */
    ownerOf(requestId: string): string | null | undefined {
        const pending = this.find(requestId);

        return pending === undefined ? undefined : pending.owner;
    }

    /* How the last card of this chat for the launch ended without waking it, once; null when it heard, or had none. */
    takeUnheard(chatId: string, launch: CardPlace): UnheardOutcome | null {
        const key = unheardKeyOf(chatId, launch);
        const outcome = this.unheard.get(key) ?? null;

        this.unheard.delete(key);

        return outcome;
    }

    /*
     * A person's yes: approves what the card shows and starts it as the held start asked. Not accepted when the card is
     * gone already. Throws when a launch changed since, which leaves the card standing and marked so, and when the project closed.
     */
    async approve(requestId: string): Promise<LaunchApproveOutcome> {
        const pending = this.find(requestId);

        if (pending === undefined) {
            return { accepted: false };
        }

        if (pending.answering) {
            throw new CodedError('approval-busy', `Ruimte is already approving ${pending.card.name}`);
        }

        if (pending.changed) {
            throw changedError(pending.card.name);
        }

        pending.answering = true;

        try {
            await this.approveParts(pending);
        } catch (e) {
            this.doneAnswering(pending);

            throw e;
        }

        const { projectId, launchId, name, restart } = pending.card;

        this.close(pending);
        this.starting.add(pending);
        this.publish();

        const key = keyOf(pending.card);
        const options: ApprovalStartOptions = { actor: 'person', place: pending.place, expect: pending.parts };
        let outcome: LaunchApproveOutcome;

        // A start that holds again raises a card of its own, which the chats that asked wait on as well.
        this.carried.set(key, pending.waking);

        try {
            this.requireOpening(pending);
            const start = await (restart ? this.starts.restart(projectId, launchId, options) : this.starts.start(projectId, launchId, options));

            outcome = { accepted: true, start };
            this.wake(pending, launchApprovalWake(name, { started: start, restart }));
        } catch (e) {
            outcome = { accepted: true, failed: errorText(e) };
            this.wake(pending, launchApprovalWake(name, { failed: errorText(e) }));
        } finally {
            this.carried.delete(key);
            this.starting.delete(pending);
        }

        return outcome;
    }

    /* A person's Not now, which wakes the chats that asked unless the card changed. False when the card is gone already. */
    decline(requestId: string): boolean {
        const pending = this.find(requestId);

        if (pending === undefined || pending.answering) {
            return false;
        }

        this.settle(pending);

        if (pending.changed) {
            this.leaveUnheard(pending, 'changed');
        } else {
            this.wake(pending, launchApprovalWake(pending.card.name, { declined: true }));
        }

        return true;
    }

    /*
     * The launches of a project changed. A card whose launches run something else now says so; one whose launch is gone,
     * or whose launches were approved as they run now and no longer as the card read them, goes quietly; one whose
     * launches were all approved exactly as the card shows them goes and wakes its chats with that.
     */
    async refresh(projectId: string): Promise<void> {
        let moved = false;

        for (const pending of [...this.pending.values()].filter(({ card }) => card.projectId === projectId)) {
            let all: ResolvedLaunch[];

            try {
                all = await this.launches.resolveAll(projectId, pending.place);
            } catch {
                break;
            }

            if (pending.answering || this.pending.get(keyOf(pending.card)) !== pending) {
                continue;
            }

            const members = currentMembers(pending, all);

            if (members === null) {
                this.close(pending);
                this.leaveUnheard(pending, 'gone');
                moved = true;
                continue;
            }

            const same = sameParts(pending.parts, partsOf(members));
            const approved = members.every((member) => member.approved);

            if (same && approved) {
                this.close(pending);
                moved = true;
                this.wake(pending, launchApprovalWake(pending.card.name, { elsewhere: true }));
            } else if (approved) {
                // Approved as it runs now, which is not what the card showed: the card stands for nothing a start would ask.
                this.close(pending);
                this.leaveUnheard(pending, 'changed');
                moved = true;
            } else {
                const sourceWaiting = sourceWaitingOf(pending.card.held, all);

                if (pending.changed === same || pending.card.sourceWaiting !== sourceWaiting) {
                    pending.changed = !same;
                    pending.card = { ...pending.card, sourceWaiting };
                    moved = true;
                }
            }
        }

        if (moved) {
            this.publish();
        }
    }

    /*
     * A person starts the launch with an `approve` of its own, as a client from before the cards does, while its card stands. The card
     * waits for how that start goes and tells its chats that, or the approval would read as one that started nothing.
     */
    answeredByStart(projectId: string, launchId: string, members: readonly ResolvedLaunch[]): StartAnswered | null {
        const pending = this.pending.get(keyOf({ projectId, launchId, ...worktreeOf(members) }));

        if (pending === undefined || pending.answering || pending.changed || !sameParts(pending.parts, partsOf(members))) {
            return null;
        }

        pending.answering = true;

        return (outcome) => {
            if (outcome === null) {
                this.doneAnswering(pending);

                return;
            }

            if (this.find(pending.card.requestId) === pending) {
                this.settle(pending);
                this.wake(pending, launchApprovalWake(pending.card.name, outcome));
            }
        };
    }

    /* The project's launches ended with its last client: its cards go, also one a person is answering, which then starts nothing. */
    ended(projectId: string): void {
        this.openings.set(projectId, this.openingOf(projectId) + 1);

        const going = [...this.pending.values()].filter((pending) => pending.card.projectId === projectId);

        for (const pending of going) {
            this.close(pending);
            this.leaveUnheard(pending, 'closed');
        }

        if (going.length > 0) {
            this.publish();
        }
    }

    /*
     * The chat stopped running or is gone: it is woken by no card, a yes under way included. A card it stood under goes to
     * the next chat that asked for the launch, else it goes.
     */
    forget(chatId: string): void {
        for (const pending of [...this.pending.values(), ...this.starting]) {
            pending.waking.delete(chatId);
        }

        for (const key of [...this.unheard.keys()]) {
            if ((JSON.parse(key) as string[])[0] === chatId) {
                this.unheard.delete(key);
            }
        }

        let moved = false;

        for (const pending of [...this.pending.values()]) {
            if (pending.owner !== chatId) {
                continue;
            }

            const next = [...pending.waking][0];

            moved = true;

            if (next === undefined) {
                this.close(pending);
                continue;
            }

            this.chats.hold(next, holdKeyOf(pending.card.requestId));
            this.chats.release(chatId, holdKeyOf(pending.card.requestId));
            pending.owner = next;
        }

        if (moved) {
            this.publish();
        }
    }

    observe(event: SessionEvent): void {
        const chatId = exitedChatOf(event);

        if (chatId !== null) {
            this.forget(chatId);
        }
    }

    /*
     * Checks every launch the start runs against what the card read and approves those that wait, in one write, so a card
     * approves all it shows or nothing. Throws when anything changed or the project closed.
     */
    private async approveParts(pending: Pending): Promise<void> {
        const { projectId, name } = pending.card;

        const approved = await this.launches.approveTogether(
            projectId,
            (all) => {
                this.requireOpening(pending);
                const members = currentMembers(pending, all);

                return members !== null && sameParts(pending.parts, partsOf(members)) ? members : null;
            },
            pending.place
        );

        this.requireOpening(pending);

        if (!approved) {
            this.markChanged(pending);

            throw changedError(name);
        }
    }

    private requireOpening(pending: Pending): void {
        if (this.projects.isClosing(pending.card.projectId) || this.openingOf(pending.card.projectId) !== pending.opening) {
            throw closedError(pending.card.name);
        }
    }

    private openingOf(projectId: string): number {
        return this.openings.get(projectId) ?? 0;
    }

    private markChanged(pending: Pending): void {
        if (!pending.changed) {
            pending.changed = true;
            this.publish();
        }
    }

    /* An answer that did not go through: the card stands again, unless its hour ran out meanwhile. */
    private doneAnswering(pending: Pending): void {
        pending.answering = false;

        if (this.pending.get(keyOf(pending.card)) === pending && this.now() >= pending.card.expiresAt) {
            this.settle(pending);
            this.leaveUnheard(pending, 'expired');
        }
    }

    private find(requestId: string): Pending | undefined {
        return [...this.pending.values()].find((pending) => pending.card.requestId === requestId);
    }

    /* Another held start of the same launch, running the same: the card stands, now also for this ask. */
    private join(pending: Pending, start: HeldStart): void {
        this.wakeLater(pending, start.chatId);

        // A person or the project asking takes a chat's card to the project's canvases, where they look; the chat still hears the answer.
        if (start.chatId === null && pending.owner !== null) {
            this.chats.release(pending.owner, holdKeyOf(pending.card.requestId));
            pending.owner = null;
        }

        // The digests are the same, so only the port of the worktree can differ from what the card showed.
        pending.card.held = heldOf(start);
        // Asked again, so it is decided on from now.
        pending.cancelExpiry();
        pending.card.expiresAt = this.now() + LAUNCH_APPROVAL_CARD_MS;
        pending.cancelExpiry = this.expireLater(pending);
        this.publish();
    }

    private wakeLater(pending: Pending, chatId: string | null): void {
        if (chatId !== null) {
            pending.waking.add(chatId);
            this.unheard.delete(unheardKeyOf(chatId, pending.card));
        }
    }

    private limitReached(projectId: string, owner: string | null, standing: Pending | undefined): boolean {
        const others = [...this.pending.values()].filter((pending) => pending !== standing);
        const ofOwner =
            owner === null
                ? others.filter((pending) => pending.owner === null && pending.card.projectId === projectId).length >= MAX_PROJECT_CARDS
                : others.filter((pending) => pending.owner === owner).length >= MAX_CARDS_PER_CHAT;

        return ofOwner || others.length >= MAX_CARDS;
    }

    private expireLater(pending: Pending): () => void {
        return this.timers.set(() => {
            // A card a person is answering when its hour runs out goes once that answer did not go through.
            if (!pending.answering) {
                this.settle(pending);
                this.leaveUnheard(pending, 'expired');
            }
        }, LAUNCH_APPROVAL_CARD_MS);
    }

    private wake(pending: Pending, wake: ProposalWake): void {
        for (const chatId of pending.waking) {
            this.answered(chatId, wake);
        }
    }

    /* The chats of a card that ended without an answer hear how it ended with their next ask of the launch. */
    private leaveUnheard(pending: Pending, outcome: UnheardOutcome): void {
        for (const chatId of pending.waking) {
            this.unheard.set(unheardKeyOf(chatId, pending.card), outcome);
        }

        // A chat that never asks again leaves its outcome behind; the oldest go first.
        for (const key of [...this.unheard.keys()].slice(0, Math.max(0, this.unheard.size - MAX_UNHEARD))) {
            this.unheard.delete(key);
        }
    }

    private close(pending: Pending): void {
        const key = keyOf(pending.card);

        if (this.pending.get(key) !== pending) {
            return;
        }

        pending.cancelExpiry();
        this.pending.delete(key);

        if (pending.owner !== null) {
            this.chats.release(pending.owner, holdKeyOf(pending.card.requestId));
        }
    }

    private settle(pending: Pending): void {
        this.close(pending);
        this.publish();
    }

    /* Every client of the person hears every card, so a phone or a window on another project can answer it. */
    private publish(): void {
        this.sinks.emit({ event: 'launch.approvals', payload: { approvals: this.list() } });
    }
}

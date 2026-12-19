import { randomUUID } from 'node:crypto';
import { CodedError } from '@adecore/agents';
import type { LaunchApproval, LaunchStartResult } from '@ruimte/contracts';
import { ClientSinks } from '../client-sinks.ts';
import { errorText } from '../error-text.ts';
import { MAX_CARDS, MAX_CARDS_PER_CHAT, type ProposalChats, type ProposalWake } from '../proposal-cards.ts';
import { realTimers, type Timers } from '../timers.ts';
import { exitedChatOf, type SessionEvent, type SessionSink } from '../wire.ts';
import { launchDigest, launchHeldOf, type ResolvedLaunch } from './store.ts';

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
    replace: boolean;
    /* The AI chat of this machine whose start it is; null for a person, the project opening, or an agent with no chat of its own. */
    chatId: string | null;
    /* Every launch the start runs: the launch, or every launch of a group, approved ones too; the card asks about those that wait. */
    members: readonly ResolvedLaunch[];
}

/* What the runner tells the cards: a held start, and a project whose launches ended with it. */
export interface LaunchHolds {
    /* The id of the card that asks the person, or null when none could be raised. */
    held(start: HeldStart): string | null;
    ended(projectId: string): void;
}

interface ApprovalLaunches {
    approveIfUnchanged(projectId: string, launchId: string, digest: string): Promise<boolean>;
    resolveAll(projectId: string): Promise<ResolvedLaunch[]>;
}

export interface ApprovalStartOptions {
    actor: 'person';
    replace: boolean;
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
    starts: ApprovalStarts;
    chats: ProposalChats;
    /* Owes a chat a turn with a person's answer (`deliver-answer`); absent in a test that only reads the cards. */
    answered?(chatId: string, wake: ProposalWake): void;
    now?: () => number;
    timers?: Timers;
    cardMs?: number;
}

export interface LaunchApproveOutcome {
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
    /* Every launch the start runs and what each runs, approved ones too; a yes approves those that wait and starts all of them. */
    parts: readonly LaunchPart[];
    replace: boolean;
    /* Every chat that asked for this launch while the card stood, which a person's answer wakes. */
    waking: Set<string>;
    changed: boolean;
    answering: boolean;
    /* The opening of the project the card was raised in; a card of an earlier opening approves and starts nothing. */
    opening: number;
    cancelExpiry: () => void;
}

function keyOf(projectId: string, launchId: string): string {
    return JSON.stringify([projectId, launchId]);
}

function unheardKeyOf(chatId: string, projectId: string, launchId: string): string {
    return JSON.stringify([chatId, projectId, launchId]);
}

function holdKeyOf(requestId: string): string {
    return `launch-approval:${requestId}`;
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

    if (!pending.group) {
        return [launch];
    }

    const members = (launch.launch.launches ?? []).map((id) => all.find((entry) => entry.launch.id === id));

    return members.every((member) => member !== undefined) ? members : null;
}

function changedError(name: string): CodedError<string> {
    return new CodedError(
        'launch-changed',
        `What ${name} runs changed since this card asked, so it stays unapproved and nothing started. Choose Not now and start it again to read what it runs now.`
    );
}

function closedError(name: string): CodedError<string> {
    return new CodedError('launch-closed', `The project of ${name} closed while you answered, so nothing started.`);
}

/* The turn that tells a chat how the person answered the card about the launch it asked to start. */
export function launchApprovalWake(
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
            text: `Approved: ${name} was approved on this machine outside its card, as the card showed it. Nothing started yet; launch_control starts it.`,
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
        return {
            text: `Approved: ${name}, as the card showed it, but what it runs changed again before it started, so nothing started and a new card asks the person; their answer wakes you.`,
            label: 'Launch: approved'
        };
    }

    return {
        text: `Approved: ${name}, as the card showed it, and it ${outcome.restart ? 'restarted' : 'started'}. launch_list shows whether it came up.`,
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
 * The cards in which a held start of a launch asks a person to approve it, one per launch of a project: another held
 * start of the same launch joins the card that stands, or replaces it with one of a new id once what it runs changed.
 * A card raised by an AI chat of this machine stands under that chat and holds it at `needs-you`; any other belongs to
 * the project. A card keeps every launch the start runs and what each runs, and a yes first checks that all of it still
 * stands, then approves those that wait through their digests and starts exactly that, as the person. A yes or a Not now
 * wakes every chat that asked, once; a card that changed, expired or went with its project or launch wakes nothing, and
 * the next `launch_control` of the launch by such a chat hears how it ended. An approval given elsewhere (a person's
 * save, an external client with the approvals box, an agent in Full access) of exactly what the card shows takes the
 * card down and wakes its chats with that.
 */
export class LaunchApprovalRequests implements LaunchHolds {
    private readonly launches: ApprovalLaunches;
    private readonly starts: ApprovalStarts;
    private readonly chats: ProposalChats;
    private readonly answered: (chatId: string, wake: ProposalWake) => void;
    private readonly now: () => number;
    private readonly timers: Timers;
    private readonly cardMs: number;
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
        this.starts = options.starts;
        this.chats = options.chats;
        this.answered = options.answered ?? (() => undefined);
        this.now = options.now ?? Date.now;
        this.timers = options.timers ?? realTimers;
        this.cardMs = options.cardMs ?? LAUNCH_APPROVAL_CARD_MS;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    held(start: HeldStart): string | null {
        const key = keyOf(start.projectId, start.launchId);
        const standing = this.pending.get(key);
        const parts = partsOf(start.members);

        // A person is answering it now, and the start their yes makes is the one this ask wanted.
        if (standing?.answering === true) {
            this.wakeLater(standing, start.chatId);

            return standing.card.requestId;
        }

        if (standing !== undefined && !standing.changed && sameParts(standing.parts, parts)) {
            this.join(standing, start);

            return standing.card.requestId;
        }

        // A card of the project stays one: it shows where the person who asked looks, whoever asks after.
        const owner = standing === undefined ? start.chatId : start.chatId === null || standing.owner === null ? null : standing.owner;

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
                held: start.members.filter((member) => !member.approved).map(launchHeldOf),
                restart: start.restart || standing?.card.restart === true,
                createdAt: now,
                expiresAt: now + this.cardMs
            },
            owner,
            group: start.members.length !== 1 || start.members[0]!.launch.id !== start.launchId,
            parts,
            replace: start.replace || standing?.replace === true,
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
    takeUnheard(chatId: string, projectId: string, launchId: string): UnheardOutcome | null {
        const key = unheardKeyOf(chatId, projectId, launchId);
        const outcome = this.unheard.get(key) ?? null;

        this.unheard.delete(key);

        return outcome;
    }

    /*
     * A person's yes. First checks that every launch the start runs still stands as the card read it, then approves those
     * that wait through their digests and starts exactly that, as the person, with the `restart` and `replace` the held
     * start asked. False when the card is gone already; a launch that changed since leaves the card standing, marked so,
     * and refuses; a project that closed meanwhile starts nothing.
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

        this.close(pending);
        this.starting.add(pending);
        this.publish();

        const { projectId, launchId, name, restart } = pending.card;
        const key = keyOf(projectId, launchId);
        const options: ApprovalStartOptions = { actor: 'person', replace: pending.replace, expect: pending.parts };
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
        if (![...this.pending.values()].some((pending) => pending.card.projectId === projectId)) {
            return;
        }

        let all: ResolvedLaunch[];

        try {
            all = await this.launches.resolveAll(projectId);
        } catch {
            return;
        }

        let moved = false;

        for (const pending of [...this.pending.values()]) {
            if (pending.card.projectId !== projectId || pending.answering || this.pending.get(keyOf(projectId, pending.card.launchId)) !== pending) {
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
            } else if (pending.changed === same) {
                pending.changed = !same;
                moved = true;
            }
        }

        if (moved) {
            this.publish();
        }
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
            if (pending.owner !== chatId || pending.answering) {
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
     * Checks every launch the start runs against what the card read before writing a single approval, then approves those
     * that wait, each only while it still runs what the card showed. Throws when anything changed or the project closed.
     */
    private async approveParts(pending: Pending): Promise<void> {
        const { projectId, name } = pending.card;
        const all = await this.launches.resolveAll(projectId);
        this.requireOpening(pending);

        const members = currentMembers(pending, all);

        if (members === null || !sameParts(pending.parts, partsOf(members))) {
            this.markChanged(pending);

            throw changedError(name);
        }

        for (const member of members.filter((candidate) => !candidate.approved)) {
            const approved = await this.launches.approveIfUnchanged(projectId, member.launch.id, launchDigest(member));
            this.requireOpening(pending);

            if (!approved) {
                this.markChanged(pending);

                throw changedError(name);
            }
        }
    }

    private requireOpening(pending: Pending): void {
        if (this.openingOf(pending.card.projectId) !== pending.opening) {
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

        if (this.pending.get(keyOf(pending.card.projectId, pending.card.launchId)) === pending && this.now() >= pending.card.expiresAt) {
            this.settle(pending);
            this.leaveUnheard(pending, 'expired');
        }
    }

    private find(requestId: string): Pending | undefined {
        return [...this.pending.values()].find((pending) => pending.card.requestId === requestId);
    }

    /* Another held start of the same launch, running the same: the card stands, now also for this ask. */
    private join(pending: Pending, start: HeldStart): void {
        pending.card.restart ||= start.restart;
        pending.replace ||= start.replace;
        this.wakeLater(pending, start.chatId);

        // A person or the project asking takes a chat's card to the project's canvases, where they look; the chat still hears the answer.
        if (start.chatId === null && pending.owner !== null) {
            this.chats.release(pending.owner, holdKeyOf(pending.card.requestId));
            pending.owner = null;
        }

        // Asked again, so it is decided on from now.
        pending.cancelExpiry();
        pending.card.expiresAt = this.now() + this.cardMs;
        pending.cancelExpiry = this.expireLater(pending);
        this.publish();
    }

    private wakeLater(pending: Pending, chatId: string | null): void {
        if (chatId !== null) {
            pending.waking.add(chatId);
            this.unheard.delete(unheardKeyOf(chatId, pending.card.projectId, pending.card.launchId));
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
        }, this.cardMs);
    }

    private wake(pending: Pending, wake: ProposalWake): void {
        for (const chatId of pending.waking) {
            this.answered(chatId, wake);
        }
    }

    /* The chats of a card that ended without an answer hear how it ended with their next ask of the launch. */
    private leaveUnheard(pending: Pending, outcome: UnheardOutcome): void {
        for (const chatId of pending.waking) {
            this.unheard.set(unheardKeyOf(chatId, pending.card.projectId, pending.card.launchId), outcome);
        }

        // A chat that never asks again leaves its outcome behind; the oldest go first.
        for (const key of [...this.unheard.keys()].slice(0, Math.max(0, this.unheard.size - MAX_UNHEARD))) {
            this.unheard.delete(key);
        }
    }

    private close(pending: Pending): void {
        const key = keyOf(pending.card.projectId, pending.card.launchId);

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

    private publish(): void {
        this.sinks.emit({ event: 'launch.approvals', payload: { approvals: this.list() } });
    }
}

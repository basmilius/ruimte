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

/* A start the runner held because a launch it covers waits on a person's approval. */
export interface HeldStart {
    projectId: string;
    launchId: string;
    name: string;
    restart: boolean;
    replace: boolean;
    /* The AI chat of this machine whose start it is; null for a person, the project opening, or an agent with no chat of its own. */
    chatId: string | null;
    /* What the approval covers: the launch, or every unapproved launch of a group. */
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

/* A person's start, as the runner makes it once the card said yes. */
interface ApprovalStarts {
    start(projectId: string, launchId: string, options: { actor: 'person'; replace: boolean }): Promise<LaunchStartResult>;
    restart(projectId: string, launchId: string, options: { actor: 'person'; replace: boolean }): Promise<LaunchStartResult>;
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

interface Pending {
    card: Omit<LaunchApproval, 'chatId' | 'changed'>;
    /* The chat the card stands under, held at `needs-you` while it does; null for a card of the project. */
    owner: string | null;
    /* What each launch the card covers runs, as the card shows it; a yes approves these and nothing else. */
    digests: ReadonlyMap<string, string>;
    replace: boolean;
    /* Every chat that asked for this launch while the card stood, which a person's answer wakes. */
    waking: Set<string>;
    changed: boolean;
    answering: boolean;
    cancelExpiry: () => void;
}

function keyOf(projectId: string, launchId: string): string {
    return JSON.stringify([projectId, launchId]);
}

function holdKeyOf(requestId: string): string {
    return `launch-approval:${requestId}`;
}

function sameDigests(left: ReadonlyMap<string, string>, right: ReadonlyMap<string, string>): boolean {
    return left.size === right.size && [...left].every(([launchId, digest]) => right.get(launchId) === digest);
}

function changedError(name: string): CodedError<string> {
    return new CodedError(
        'launch-changed',
        `What ${name} runs changed since this card asked, so it stays unapproved and nothing started. Choose Not now and start it again to read what it runs now.`
    );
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
            text: `Approved: ${name} was approved on this machine outside its card. Nothing started yet; launch_control starts it.`,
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
            text: `Approved: ${name}, as the card showed it, but what it runs changed again before it started, so nothing started and a new card asks the person.`,
            label: 'Launch: approved'
        };
    }

    return {
        text: `Approved: ${name}, as the card showed it, and it ${outcome.restart ? 'restarted' : 'started'}. launch_list shows whether it came up.`,
        label: 'Launch: approved'
    };
}

/*
 * The cards in which a held start of a launch asks a person to approve it, one per launch of a project: another held
 * start of the same launch joins the card that stands, or replaces it with one of a new id once what it runs changed.
 * A card raised by an AI chat of this machine stands under that chat and holds it at `needs-you`; any other belongs to
 * the project. A yes approves through the digests the card shows, so a launch edited since stays unapproved, and then
 * starts it as the held start asked, as the person. A yes or a Not now wakes every chat that asked, once; a card that
 * changed, expired or went with its chat or project wakes nothing. An approval given elsewhere (a person's save, an
 * external client with the approvals box, an agent in Full access) takes the card down and wakes the chats with that.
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
        const digests = new Map(start.members.map((member) => [member.launch.id, launchDigest(member)]));

        // A person is answering it now, and the start their yes makes is the one this ask wanted.
        if (standing?.answering === true) {
            this.wakeLater(standing, start.chatId);

            return standing.card.requestId;
        }

        if (standing !== undefined && !standing.changed && sameDigests(standing.digests, digests)) {
            this.join(standing, start);

            return standing.card.requestId;
        }

        // A card of the project stays one: it shows where the person who asked looks, whoever asks after.
        const owner = standing === undefined ? start.chatId : start.chatId === null || standing.owner === null ? null : standing.owner;

        if (this.limitReached(owner, standing)) {
            return null;
        }

        const now = this.now();
        const pending: Pending = {
            card: {
                requestId: randomUUID(),
                projectId: start.projectId,
                launchId: start.launchId,
                name: start.name,
                held: start.members.map(launchHeldOf),
                restart: start.restart || standing?.card.restart === true,
                createdAt: now,
                expiresAt: now + this.cardMs
            },
            owner,
            digests,
            replace: start.replace || standing?.replace === true,
            waking: new Set(standing?.waking),
            changed: false,
            answering: false,
            cancelExpiry: () => undefined
        };

        if (start.chatId !== null) {
            pending.waking.add(start.chatId);
        }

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

    /*
     * A person's yes. Approves each launch the card covers only while it still runs what the card shows, then starts the
     * launch as the held start asked, as the person. False when the card is gone already; a launch that changed since
     * leaves the card standing, marked so, and refuses.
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
        const changed: string[] = [];

        try {
            for (const [launchId, digest] of pending.digests) {
                if (!(await this.launches.approveIfUnchanged(pending.card.projectId, launchId, digest))) {
                    changed.push(launchId);
                }
            }
        } catch (e) {
            pending.answering = false;

            throw e;
        }

        if (changed.length > 0) {
            pending.answering = false;
            pending.changed = true;
            this.publish();

            throw changedError(pending.card.name);
        }

        this.settle(pending);

        const { projectId, launchId, name, restart } = pending.card;
        const options = { actor: 'person', replace: pending.replace } as const;
        let outcome: LaunchApproveOutcome;

        try {
            const start = await (restart ? this.starts.restart(projectId, launchId, options) : this.starts.start(projectId, launchId, options));

            outcome = { accepted: true, start };
            this.wake(pending, launchApprovalWake(name, { started: start, restart }));
        } catch (e) {
            outcome = { accepted: true, failed: errorText(e) };
            this.wake(pending, launchApprovalWake(name, { failed: errorText(e) }));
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

        if (!pending.changed) {
            this.wake(pending, launchApprovalWake(pending.card.name, { declined: true }));
        }

        return true;
    }

    /*
     * The launches of a project changed: a card whose launches were all approved since goes and wakes its chats, one whose
     * launch is gone goes quietly, and one whose launch runs something else now says so.
     */
    async refresh(projectId: string): Promise<void> {
        if (![...this.pending.values()].some((pending) => pending.card.projectId === projectId)) {
            return;
        }

        let resolved: ResolvedLaunch[];

        try {
            resolved = await this.launches.resolveAll(projectId);
        } catch {
            return;
        }

        const byId = new Map(resolved.map((entry) => [entry.launch.id, entry]));
        let moved = false;

        for (const pending of [...this.pending.values()]) {
            if (pending.card.projectId !== projectId || pending.answering) {
                continue;
            }

            const members = [...pending.digests.keys()].map((launchId) => byId.get(launchId));

            if (members.some((member) => member === undefined)) {
                this.close(pending);
                moved = true;
            } else if (members.every((member) => member!.approved)) {
                this.close(pending);
                moved = true;
                this.wake(pending, launchApprovalWake(pending.card.name, { elsewhere: true }));
            } else {
                const changed = members.some((member) => launchDigest(member!) !== pending.digests.get(member!.launch.id));

                if (changed !== pending.changed) {
                    pending.changed = changed;
                    moved = true;
                }
            }
        }

        if (moved) {
            this.publish();
        }
    }

    /* The project's launches ended with its last client: nothing is left to start. */
    ended(projectId: string): void {
        this.closeWhere((pending) => pending.card.projectId === projectId);
    }

    /* The chat stopped running or is gone: its own cards go, and it is woken by none. */
    forget(chatId: string): void {
        for (const pending of this.pending.values()) {
            pending.waking.delete(chatId);
        }

        this.closeWhere((pending) => pending.owner === chatId);
    }

    observe(event: SessionEvent): void {
        const chatId = exitedChatOf(event);

        if (chatId !== null) {
            this.forget(chatId);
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
        }
    }

    private limitReached(owner: string | null, standing: Pending | undefined): boolean {
        const others = [...this.pending.values()].filter((pending) => pending !== standing);
        const ofOwner = owner === null ? 0 : others.filter((pending) => pending.owner === owner).length;

        return ofOwner >= MAX_CARDS_PER_CHAT || others.length >= MAX_CARDS;
    }

    private expireLater(pending: Pending): () => void {
        return this.timers.set(() => {
            if (!pending.answering) {
                this.settle(pending);
            }
        }, this.cardMs);
    }

    private wake(pending: Pending, wake: ProposalWake): void {
        for (const chatId of pending.waking) {
            this.answered(chatId, wake);
        }
    }

    private closeWhere(matches: (pending: Pending) => boolean): void {
        const going = [...this.pending.values()].filter((pending) => matches(pending) && !pending.answering);

        for (const pending of going) {
            this.close(pending);
        }

        if (going.length > 0) {
            this.publish();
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

import { createHash, randomBytes } from 'node:crypto';
import { systemClock, type Clock } from '@adecore/agents/coordination';
import { unrefTimeout } from '@adecore/utils/async';
import {
    PUSH_NOTIFY_DEFAULT,
    chatWaitAsk,
    clipText,
    quietState,
    scheduledWakeupAt,
    terminalWaitAsk,
    type WaitAsk,
    type ChatInfo,
    type ChatItem,
    type ChatTurnLimit,
    type EventMap,
    type AgentStatus,
    type ProcessAlert,
    type PushNotifyKind,
    type PushSubscribePayload,
    type PushAttentionEntry,
    type QuietHours
} from '@ruimte/contracts';
import {
    ADDRESS_BOOK_URL,
    MACHINE_ACTIVITY_NODE,
    MACHINE_WIDGETS_NODE,
    PUSH_APPROVAL_MAX_AGE_MS,
    PUSH_MAX_AGE_MS,
    PUSH_WIDGET_APPROVAL_MAX,
    pushMessage,
    pushCollapseIdMessage,
    PushAlertContentSchema,
    type PushActivityContent,
    type PushAlertContent,
    type PushEnvelope,
    type PushRouting,
    type PushWidgetApproval,
    type PushWidgetState
} from '@ruimte/pulsar';
import type { AuthStore } from '../auth/auth-store.ts';
import { MAX_WAIT_MS } from '../timers.ts';
import type { SessionEvent } from '../wire.ts';
import { PushAttention } from './attention.ts';
import { encryptPush } from './encrypt.ts';
import { limitBody, limitKey, limitWindow, type LimitContext } from './limit-alert.ts';
import { processAlertBody } from './process-alert.ts';
import { QuietHold, type QuietRelease, type WithheldAlert } from './quiet-hold.ts';
import type { SnoozeChange } from './snoozes.ts';
import { waitText, widgetAsk, type WaitCard } from './wait-text.ts';
import { widgetState, withWidgets, type WidgetPlace } from './widget-state.ts';
import { WidgetSync } from './widget-sync.ts';

interface ActivityNode {
    nodeId: string;
    target: PushAlertContent['target'];
    title: string;
    status: AgentStatus;

    /* What it goes on with after its turn: agents of its own, or only commands it left running. */
    goesOn?: 'agents' | 'commands';
}

interface PushServiceOptions {
    auth: AuthStore;
    attentionPath?: string;
    identity: { id: string; sign(message: string): string };
    now?: () => number;
    machineName?: () => string;
    activityNodes?: () => ActivityNode[];
    placeOf?: (nodeId: string) => WidgetPlace | null;
    /* The agent that waits on this one for an open task. */
    parentOf?: (nodeId: string) => string | null;
    titleFor?: (nodeId: string) => string | null;
    projectOf?: (nodeId: string) => string | null;
    /* Whether a person can open the node. A mark on any other, a hidden agent or a node since removed, would stay unread on a badge forever. */
    shows?: (nodeId: string) => boolean;
    targetOf?: (nodeId: string) => PushAlertContent['target'];
    send?: (push: PushEnvelope) => Promise<number>;
    onError?: (error: unknown) => void;
    snoozes?: Snoozes;
    schedule?: (delayMs: number, run: () => void) => () => void;
    limitContext?: (chatId: string) => LimitContext | null;

    /* The cards of Ruimte's own that hold a chat, which its requests do not name. */
    cardsOf?: (chatId: string) => readonly WaitCard[];

    clock?: Clock;
}

interface Delivery {
    /* Someone asked for this alert (`alert` tool), so quiet hours do not hold it. */
    asked?: boolean;

    /* The limit this alert raises, which counts as raised only once a phone got it. */
    limit?: LimitReservation;

    /* A wait's alert, whose body says what the node asks when it goes out rather than when it was raised. */
    wait?: boolean;

    /* Only these sessions hear it: the one whose quiet hours ended, or those an earlier try did not reach. */
    sessions?: readonly string[];

    /* How often this alert was tried again before. */
    retries?: number;
}

/* `failed` may work a moment later; `refused` never will for this push. */
type SendOutcome = 'sent' | 'failed' | 'refused';

interface MachineActivityState {
    /* What the device was last told, null when a change did not arrive. */
    key: string | null;
    refreshAt: number;
}

/* The provider and account of a chat as it stopped, which `limitContext` names when it can. */
interface ChatLimit {
    limit: ChatTurnLimit;
    provider: string;
    account: string;
}

interface Snoozes {
    isSnoozed(nodeId: string): boolean;
    noteStatus(nodeId: string, needsYou: boolean): void;
    observe(listener: (change: SnoozeChange) => void): () => void;
}

interface HeldAlert extends Delivery {
    content: PushAlertContent;
    issuedAt: number;
    preference: PushNotifyKind;
    ledger: boolean;
    dueAt: number;
}

interface LimitReservation {
    key: string;
    until: number;
}

interface NodeState {
    target: PushAlertContent['target'];
    status: AgentStatus;
    title: string;
    startedAt: number;
    ask: WaitAsk | null;

    /* When the oldest request was raised, which orders it among the cards; 0 for a terminal, which has none. */
    askedAt: number;

    /* The limit the chat's latest state reports, so a chat that waits on a limit alert can be checked against it. */
    limit: ChatLimit | null;

    /* What cut the last turn off, which an idle chat says beside its status. A usage limit has an alert of its own. */
    cutOff: CutOff | null;
}

type CutOff = 'error' | 'overload';

const TURN_BODIES = {
    error: 'The agent stopped with an error.',
    overload: 'The agent stopped because the model is overloaded.'
} as const satisfies Record<CutOff, string>;

function cutOffOf({ failure, limit }: Pick<ChatInfo, 'failure' | 'limit'>): CutOff | null {
    if (failure?.kind === 'overload' || limit?.kind === 'overload') {
        return 'overload';
    }

    return failure?.kind === 'error' ? 'error' : null;
}

const TITLE_MAX = 160;
const BODY_MAX = 500;
const REASON_MAX = 250;
/* How long a client's report of a person at it holds; the client renews it well within that. */
const PRESENCE_LEASE_MS = 60_000;
const HOLD_MS = 60_000;
// Short, since an approval card on the phone expires after `PUSH_APPROVAL_MAX_AGE_MS`.
const APPROVAL_HOLD_MS = 10_000;
// How long one limit without a reset time keeps its other chats quiet.
const LIMIT_QUIET_MS = 3_600_000;
// The CLI opens its final turn for a Monitor once the stream ended, so a line's turn that ends after the Monitor waits for it.
const MONITOR_GRACE_MS = 5_000;
// Together past the minute the address book counts its rate limit in, and within the life of an alert.
const ALERT_RETRY_DELAYS_MS = [5_000, 15_000, 45_000];
// The address book has an activity go stale 15 minutes after its last update, and Apple may hold a low-priority one back a while.
const ACTIVITY_REFRESH_MS = 10 * 60_000;
const ACTIVITY_RETRY_MS = 2 * 60_000;

/* A person may allow from the lock screen, so it names the tool, what it is for and why it asks; a long description leaves the reason its room. */
function approvalBody({ toolName, description, reason }: Extract<ChatItem, { kind: 'approval' }>): string {
    const what = description === null || description === toolName ? toolName : `${toolName}: ${description}`;

    if (!reason) {
        return clipText(what, BODY_MAX);
    }

    const why = clipText(reason, REASON_MAX);

    return `${clipText(what, BODY_MAX - why.length - 1)}\n${why}`;
}

function holdMs(content: PushAlertContent): number {
    return content.kind === 'approval' ? APPROVAL_HOLD_MS : HOLD_MS;
}

/* A Monitor still running in the chat's background work; a scheduled wakeup is listed as a monitor too, but is none. */
function holdsMonitor(info: Pick<ChatInfo, 'background'>): boolean {
    return info.background?.some((task) => task.kind === 'monitor' && scheduledWakeupAt(task) === null) ?? false;
}

/* What a subscription hears of for a node: the list its project has, else its own, else what every device heard before it could choose. */
function notifyKinds(subscription: PushSubscribePayload, projectId: string | null): readonly PushNotifyKind[] {
    return (
        (projectId === null ? undefined : subscription.projects?.find((entry) => entry.projectId === projectId)?.notify) ??
        subscription.notify ??
        PUSH_NOTIFY_DEFAULT
    );
}

async function sendToAddressBook(push: PushEnvelope): Promise<number> {
    const response = await fetch(`${ADDRESS_BOOK_URL}/v1/push`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(push),
        signal: AbortSignal.timeout(10_000)
    });
    await response.body?.cancel();
    return response.status;
}

export class PushService {
    readonly attention: PushAttention;
    private readonly listeners = new Set<(entry: PushAttentionEntry) => void>();
    private readonly notificationListeners = new Set<(alert: EventMap['push.notification']) => void>();
    private alertQueue = Promise.resolve();
    private readonly options: PushServiceOptions;
    private readonly connectedSessions = new Map<string, number>();
    private readonly nodes = new Map<string, NodeState>();
    /* The approvals each chat still waits on, by request id, so the end of a snooze raises the card again. */
    private readonly approvals = new Map<string, Map<string, PushAlertContent>>();
    /* The process warnings already pushed, so a warning that stays raised pushes once. */
    private readonly processAlertIds = new Set<string>();
    /* The usage limits already pushed, by `limitKey`, with the time each lifts; a restart forgets them and costs one push more at most. */
    private readonly limitAlerts = new Map<string, number>();
    /*
     * The limits whose alert is on its way, with the chats that stopped on the same limit meanwhile and wait to
     * see whether it reaches a phone, each with the time it stopped. A chat waits as a node id and is looked at
     * again as it is then, since a stop that is over must not come back as a new one.
     */
    private readonly limitPending = new Map<string, Map<string, number>>();
    /* The chats whose latest turn the CLI opened itself, with neither a person nor a wake of the daemon opening it. */
    private readonly agentTurns = new Set<string>();
    /* The turn a wake of the daemon opened last, by chat, which keeps `origin: 'agent'` once its prompt is acknowledged. */
    private readonly wakeTurns = new Map<string, string>();
    /* The nodes unread for a finished turn alone. No alert of theirs is on a phone, so a read of one sends no push to take it back. */
    private readonly turnMarks = new Set<string>();
    /* The chats whose turn the CLI opened while a Monitor ran, which is a line of that Monitor rather than a finished turn. */
    private readonly monitorTurns = new Set<string>();
    /* The finished turns that wait out `MONITOR_GRACE_MS`, by chat, each with the timer that pushes it. */
    private readonly monitorGraces = new Map<string, unknown>();
    private readonly clock: Clock;
    private machineActivityQueue = Promise.resolve();
    private machineStartedAt = 0;
    /* The nodes that worked or waited since the machine's activity started, so an older failure does not count in it. */
    private readonly activityRound = new Set<string>();
    private readonly machineActivityStates = new Map<string, MachineActivityState>();
    private cancelActivityRefresh: (() => void) | null = null;
    /* When the newest alert each device was due for a node was issued, so an older one tried again does not replace it on the phone. */
    private readonly newestAlerts = new Map<string, number>();
    private readonly pending = new Set<Promise<void>>();
    private readonly presentClients = new Map<string, number>();
    private held: HeldAlert[] = [];
    private cancelRelease: (() => void) | null = null;
    private readonly now: () => number;
    private readonly schedule: (delayMs: number, run: () => void) => () => void;
    private readonly quietHold: QuietHold;
    private readonly widgets: WidgetSync;

    constructor(options: PushServiceOptions) {
        this.options = options;
        this.now = options.now ?? Date.now;
        this.clock = options.clock ?? systemClock;
        this.schedule = options.schedule ?? unrefTimeout;
        this.attention = new PushAttention(options.attentionPath, this.now);
        options.snoozes?.observe((change) => this.snoozeChanged(change));
        this.quietHold = new QuietHold({
            clock: options.clock,
            now: this.now,
            subscriptions: async () =>
                (await options.auth.pushSubscriptions()).map(({ sessionId, subscription }) => ({ sessionId, quietHours: subscription.quietHours })),
            release: (sessionId, released) => this.releaseQuiet(sessionId, released),
            track: (work) => this.track(work)
        });
        this.widgets = new WidgetSync({
            now: this.now,
            schedule: this.schedule,
            subscriptions: () => options.auth.pushSubscriptions(),
            state: () => this.widgetState(),
            connected: (sessionId) => this.connectedSessions.has(sessionId),
            send: (sessionId, subscription, state) => this.sendWidgets(sessionId, subscription, state),
            queue: (work) => this.queueAlert(work)
        });
    }

    /* A device changed its choices, quiet hours among them: what waited for hours that no longer hold goes out. */
    subscriptionsChanged(): void {
        this.track(this.quietHold.look());
        this.synchronizeActivities();
    }

    /* The ledger as clients mark nodes from it: only the nodes a person can open. */
    marks(): PushAttentionEntry[] {
        return this.attention.snapshot().filter((entry) => this.shows(entry.nodeId));
    }

    observeAttention(listener: (entry: PushAttentionEntry) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    observeNotification(listener: (alert: EventMap['push.notification']) => void): () => void {
        this.notificationListeners.add(listener);
        return () => {
            this.notificationListeners.delete(listener);
        };
    }

    notify(
        target: PushAlertContent['target'],
        nodeId: string,
        title: string,
        body: string,
        destination: Pick<EventMap['push.notification'], 'projectId' | 'viewId'>
    ): void {
        const alert = { ...destination, nodeId, title: clipText(title, TITLE_MAX), body: clipText(body, BODY_MAX) };
        // Someone asked for this one, so it reaches the phone even while a person is at a desktop.
        this.enqueue(this.attentionContent(target, nodeId, alert.title, alert.body), true);
        for (const listener of this.notificationListeners) {
            listener(alert);
        }
    }

    read(nodeId: string, issuedAt: number): void {
        const entry = this.attention.read(nodeId, issuedAt);
        if (!entry) {
            return;
        }
        this.tell(entry);

        if (this.turnMarks.has(nodeId)) {
            if (entry.readThrough >= entry.issuedAt) {
                this.turnMarks.delete(nodeId);
            }

            return;
        }

        // Keep a read behind any alert already in flight to APNs.
        this.queueAlert(async () => {
            for (const { sessionId, subscription } of await this.options.auth.pushSubscriptions()) {
                if (!subscription.readSync || this.connectedSessions.has(sessionId)) {
                    continue;
                }
                const routing = { ...this.routing(subscription, nodeId, this.now() + PUSH_MAX_AGE_MS), issuedAt: Math.max(this.now(), entry.readThrough) };
                const content = this.besideWidgets(subscription, { nodeId, through: entry.readThrough, expiresAt: routing.expiresAt });
                const outcome = await this.sendCurrent(sessionId, subscription, this.encrypt(routing, subscription, content));

                if (outcome === 'sent' && content.widgets) {
                    this.widgets.tell(sessionId, content.widgets, true);
                }
            }
        });
    }

    connected(sessionId: string | null): () => void {
        if (sessionId === null) {
            return () => undefined;
        }
        this.connectedSessions.set(sessionId, (this.connectedSessions.get(sessionId) ?? 0) + 1);
        this.widgets.forget(sessionId);
        return () => {
            const count = (this.connectedSessions.get(sessionId) ?? 1) - 1;
            if (count === 0) {
                this.connectedSessions.delete(sessionId);
                this.widgets.changed();
            } else {
                this.connectedSessions.set(sessionId, count);
            }
        };
    }

    /*
     * A person at a desktop sees an alert there, so the phone gets it only once they leave or let it
     * stand: see `releaseHeld`. A client that stops reporting, or goes, ends its part.
     */
    reportPresence(clientId: string, present: boolean): void {
        if (present) {
            this.presentClients.set(clientId, this.now() + PRESENCE_LEASE_MS);
        } else if (!this.presentClients.delete(clientId)) {
            return;
        }
        this.releaseHeld();
    }

    consume(event: SessionEvent): void {
        if (event.event === 'session.exit') {
            this.nodes.delete(event.payload.sessionId);
            this.synchronizeActivities();
        }
        if (event.event === 'session.list-changed') {
            this.synchronizeActivities();
        }
        if (event.event === 'session.status' && event.payload.agent) {
            const { sessionId, agent } = event.payload;
            this.status('terminal', sessionId, agent.status, agent.suggestedTitle ?? 'Agent', terminalWaitAsk(agent.requests));
        } else if (event.event === 'chat.event') {
            const { chatId, event: chat } = event.payload;
            if (chat.type === 'info') {
                const { info } = chat;
                const limit = info.limit ? { limit: info.limit, provider: info.provider, account: info.account ?? info.provider } : null;
                this.status('chat', chatId, info.status, info.suggestedTitle ?? 'Agent', chatWaitAsk(info.requests), {
                    askedAt: info.requests?.[0]?.createdAt ?? 0,
                    limit,
                    cutOff: cutOffOf(info),
                    monitor: holdsMonitor(info)
                });
            } else if (chat.type === 'item' && chat.item.kind === 'turn' && chat.item.state === 'running') {
                // Every turn opens with `deliveryPending` until the CLI acknowledges its prompt; of the agent's own, only a wake does.
                if (chat.item.deliveryPending === true) {
                    this.wakeTurns.set(chatId, chat.item.id);
                }

                // A turn without an origin is from before the field, when only a person started one.
                if (chat.item.origin === 'agent' && this.wakeTurns.get(chatId) !== chat.item.id) {
                    this.agentTurns.add(chatId);
                } else {
                    this.agentTurns.delete(chatId);
                }
            } else if (chat.type === 'item' && chat.item.kind === 'approval') {
                this.approval(chatId, chat.item);
            }
        }
    }

    async settled(): Promise<void> {
        while (this.pending.size) {
            await Promise.all([...this.pending]);
        }
    }

    private approval(chatId: string, item: Extract<ChatItem, { kind: 'approval' }>): void {
        const waiting = this.approvals.get(chatId) ?? new Map<string, PushAlertContent>();
        this.approvals.set(chatId, waiting);
        this.widgets.changed();
        if (item.decision !== 'pending') {
            waiting.delete(item.requestId);
            return;
        }
        if (waiting.has(item.requestId)) {
            return;
        }
        const card: PushAlertContent = {
            kind: 'approval',
            target: 'chat',
            nodeId: chatId,
            title: clipText(this.titleOf(chatId, this.nodes.get(chatId)?.title ?? 'Agent needs permission'), TITLE_MAX),
            body: approvalBody(item),
            requestId: item.requestId,
            choices: [
                { id: 'allow', kind: 'allow', label: 'Allow' },
                { id: 'deny', kind: 'deny', label: 'Deny' },
                ...(item.canAllowAlways ? [{ id: 'allow-always', kind: 'remember' as const, label: 'Always allow' }] : [])
            ],
            expiresAt: this.now() + PUSH_APPROVAL_MAX_AGE_MS
        };

        // A card that cannot be sent must not hold back the wait, which still says that the chat needs a person.
        if (!PushAlertContentSchema.safeParse(card).success) {
            return;
        }

        waiting.set(item.requestId, card);

        if (!this.snoozed(chatId)) {
            this.enqueue(card);
        }
    }

    private status(
        target: PushAlertContent['target'],
        nodeId: string,
        status: AgentStatus,
        title: string,
        ask: WaitAsk | null,
        { askedAt, limit, cutOff, monitor }: { askedAt: number; limit: ChatLimit | null; cutOff: CutOff | null; monitor: boolean } = {
            askedAt: 0,
            limit: null,
            cutOff: null,
            monitor: false
        }
    ): void {
        title = this.titleOf(nodeId, title);
        this.options.snoozes?.noteStatus(nodeId, status === 'needs-you');
        const previous = this.nodes.get(nodeId);
        const turnStarts = status === 'running' && previous?.status !== 'running' && previous?.status !== 'needs-you';
        const startedAt = turnStarts ? this.now() : (previous?.startedAt ?? this.now());
        this.nodes.set(nodeId, { target, status, title, startedAt, ask, askedAt, limit, cutOff });
        this.noteMonitor(nodeId, status, turnStarts, monitor);
        this.synchronizeActivities();
        if (status === previous?.status) {
            return;
        }
        this.leaveStandby(nodeId);
        if (status === 'running' || status === 'exited') {
            const entry = this.attention.snapshot().find((entry) => entry.nodeId === nodeId);
            if (entry) {
                this.read(nodeId, entry.issuedAt);
            }
        }
        if (status === 'needs-you' && !this.snoozed(nodeId)) {
            this.waitAlert(target, nodeId, title);
        }
        const ended = previous?.status === 'running' && (status === 'idle' || status === 'error');
        const stopped = ended && !this.snoozed(nodeId);

        if (stopped && limit?.limit.kind === 'usage') {
            this.limitAlert(target, nodeId, title, limit);
            this.stampFinished(nodeId);
        } else if (stopped && status === 'idle' && this.monitorTurns.has(nodeId)) {
            if (!monitor) {
                this.awaitMonitorEnd(target, nodeId);
            }
        } else if (stopped) {
            this.turnEnded(this.finishedTurn(target, nodeId, title, cutOff ?? (status === 'error' ? 'error' : null)));
        } else if (ended) {
            this.stampFinished(nodeId);
        }
    }

    private finishedTurn(target: PushAlertContent['target'], nodeId: string, title: string, cutOff: CutOff | null): PushAlertContent {
        return {
            kind: 'turn',
            target,
            nodeId,
            title: clipText(title, TITLE_MAX),
            body: cutOff === null ? 'The agent finished its turn.' : TURN_BODIES[cutOff],
            expiresAt: this.now() + PUSH_MAX_AGE_MS,
            // An overload passes by itself, so it says why the turn stopped without sounding as an error.
            event: cutOff === 'error' ? 'error' : 'finished'
        };
    }

    /*
     * Tells a turn the CLI opened for a Monitor's line apart from one it finished: a chat holds that mark
     * from the turn's start, or from the first state that shows the Monitor running while the turn does.
     * A turn that starts replaces a finished one still waiting out its grace.
     */
    private noteMonitor(nodeId: string, status: AgentStatus, turnStarts: boolean, monitor: boolean): void {
        if (turnStarts || status === 'exited') {
            this.cancelMonitorGrace(nodeId);
            this.monitorTurns.delete(nodeId);
        }

        if (status === 'exited') {
            this.agentTurns.delete(nodeId);
            this.wakeTurns.delete(nodeId);
        } else if (monitor && this.agentTurns.has(nodeId)) {
            this.monitorTurns.add(nodeId);
        }
    }

    /* A Monitor's line whose turn ended after the Monitor did may be its last, unless the final turn starts in time. */
    private awaitMonitorEnd(target: PushAlertContent['target'], nodeId: string): void {
        this.cancelMonitorGrace(nodeId);
        this.monitorGraces.set(
            nodeId,
            this.clock.setTimeout(() => {
                this.monitorGraces.delete(nodeId);
                const node = this.nodes.get(nodeId);

                if (node?.status === 'idle' && !this.snoozed(nodeId)) {
                    this.turnEnded(this.finishedTurn(target, nodeId, node.title, node.cutOff));
                }
            }, MONITOR_GRACE_MS)
        );
    }

    private cancelMonitorGrace(nodeId: string): void {
        const timer = this.monitorGraces.get(nodeId);

        if (timer !== undefined) {
            this.clock.clearTimeout(timer);
            this.monitorGraces.delete(nodeId);
        }
    }

    private tell(entry: PushAttentionEntry): void {
        if (!this.shows(entry.nodeId)) {
            return;
        }
        for (const listener of this.listeners) {
            listener(entry);
        }
    }

    private shows(nodeId: string): boolean {
        return this.options.shows?.(nodeId) ?? true;
    }

    private titleOf(nodeId: string, fallback: string): string {
        return this.options.titleFor?.(nodeId) || fallback;
    }

    private snoozed(nodeId: string): boolean {
        return this.options.snoozes?.isSnoozed(nodeId) ?? false;
    }

    private quietHoursOf(subscription: PushSubscribePayload): QuietHours | null {
        const hours = subscription.quietHours;

        return hours !== undefined && quietState(hours, this.now()).quiet ? hours : null;
    }

    /*
     * The quiet hours of a device ended, so it hears what still waits, each alert looked at again as a held
     * one is: a snoozed node, an approval already answered and a limit that lifted in the night stay silent,
     * and the rest goes out fresh, to that device only.
     */
    private releaseQuiet(sessionId: string, { alerts, activities }: QuietRelease): void {
        const now = this.now();
        const limits = new Set<string>();

        for (const alert of alerts) {
            const { content } = alert;

            if (
                this.snoozed(content.nodeId) ||
                (alert.ledger && this.attention.isRead(content.nodeId, alert.issuedAt)) ||
                (alert.wait && !this.waiting(content.nodeId)) ||
                (content.kind === 'approval' && !this.approvals.get(content.nodeId)?.has(content.requestId ?? '')) ||
                (content.resetsAt !== undefined && content.resetsAt <= now) ||
                (alert.limit !== undefined && limits.has(alert.limit))
            ) {
                continue;
            }

            if (alert.limit !== undefined) {
                limits.add(alert.limit);
            }

            // The pulsar worker refuses an envelope older than `PUSH_MAX_AGE_MS`, so a release goes out as issued now.
            const issuedAt = this.reissue(alert);
            const fresh = {
                ...this.worded(content, alert.wait),
                expiresAt: issuedAt + (content.kind === 'approval' ? PUSH_APPROVAL_MAX_AGE_MS : PUSH_MAX_AGE_MS)
            };

            this.queueAlert(() => this.deliverAlert(fresh, issuedAt, 'needs-you', alert.ledger, { sessions: [sessionId], wait: alert.wait }));
        }

        if (activities) {
            this.synchronizeActivities();
        }
    }

    private waiting(nodeId: string): boolean {
        return this.activityNodes().find((node) => node.nodeId === nodeId)?.status === 'needs-you';
    }

    /*
     * The time a released alert is issued at. One in the ledger moves its entry along, since a phone marks
     * the push read by that time and a read acknowledgment names the entry it saw; a read of the old entry
     * was checked before this.
     */
    private reissue(alert: WithheldAlert): number {
        if (!alert.ledger) {
            return this.now();
        }

        this.turnMarks.delete(alert.content.nodeId);
        const entry = this.attention.notify(alert.content.nodeId);

        this.tell(entry);

        return entry.issuedAt;
    }

    private activityNodes(): ActivityNode[] {
        return this.options.activityNodes?.() ?? [...this.nodes].map(([nodeId, node]) => ({ nodeId, ...node }));
    }

    /*
     * A snoozed node takes back the alert it already raised, as the desktop closes its notification, and
     * its activity goes quiet. A snooze that runs out on a node still waiting is a new wait and raises the
     * alert again, the approval cards it waits on if it has any; one a person ended raises nothing.
     */
    private snoozeChanged({ kind, nodeId }: SnoozeChange): void {
        const node = this.activityNodes().find((entry) => entry.nodeId === nodeId);
        if (kind === 'snoozed' && node) {
            this.options.snoozes?.noteStatus(nodeId, node.status === 'needs-you');
        }
        if (kind === 'snoozed') {
            const entry = this.attention.snapshot().find((candidate) => candidate.nodeId === nodeId);
            if (entry && entry.readThrough < entry.issuedAt) {
                this.read(nodeId, entry.issuedAt);
            }
        }
        if (kind === 'woke' && node?.status === 'needs-you') {
            const cards = [...(this.approvals.get(nodeId)?.values() ?? [])];
            for (const card of cards) {
                this.enqueue({ ...card, expiresAt: this.now() + PUSH_APPROVAL_MAX_AGE_MS });
            }
            if (cards.length === 0) {
                this.waitAlert(node.target, nodeId, this.titleOf(nodeId, node.title));
            }
        }
        this.synchronizeActivities();
    }

    /* Something a person has to step in on that no status says: a task that failed, a wake the daemon gave up on. */
    alert(target: PushAlertContent['target'], nodeId: string, title: string, body: string): void {
        this.enqueue(this.attentionContent(target, nodeId, title, body));
    }

    /*
     * A chat stopped on its plan's usage limit: an attention alert, since the work stands still until someone
     * acts. The first chat on one limit of one account that a phone hears about raises it and the rest stay
     * quiet until it lifts. A chat nobody follows reaches no phone and so leaves the limit for the next one.
     */
    private limitAlert(target: PushAlertContent['target'], nodeId: string, title: string, chatLimit: ChatLimit): void {
        const { limit, provider, account } = chatLimit;
        const now = this.now();

        for (const [key, until] of this.limitAlerts) {
            if (until <= now) {
                this.limitAlerts.delete(key);
            }
        }

        const key = limitKey(provider, account, limit.resetsAt);

        if (this.limitAlerts.has(key)) {
            this.markUnread(nodeId);

            return;
        }

        const standby = this.limitPending.get(key);

        if (standby) {
            standby.set(nodeId, now);
            this.markUnread(nodeId);

            return;
        }

        this.limitPending.set(key, new Map());

        const context = this.options.limitContext?.(nodeId) ?? null;
        const body = limitBody(context, limitWindow(context?.windows ?? [], limit.resetsAt));
        const until = limit.resetsAt !== undefined && limit.resetsAt > now ? limit.resetsAt : now + LIMIT_QUIET_MS;
        this.enqueue(
            {
                ...this.attentionContent(target, nodeId, title, body),
                event: 'limit',
                ...(context?.resumes ? {} : { timeSensitive: true }),
                ...(limit.resetsAt === undefined ? {} : { resetsAt: Math.round(limit.resetsAt) })
            },
            false,
            false,
            { key, until }
        );
    }

    /* Counts the limit as raised when a phone got its alert, and otherwise lets the chats that waited on it try again. */
    private settleLimit({ key, until }: LimitReservation, sent: boolean): void {
        const standby = this.limitPending.get(key) ?? new Map<string, number>();

        this.limitPending.delete(key);

        if (sent) {
            this.limitAlerts.set(key, until);

            return;
        }

        for (const [nodeId, stoppedAt] of standby) {
            this.retryLimit(nodeId, key, stoppedAt);
        }
    }

    /* Alerts a waiting chat the way a fresh stop would, if it is still stopped on that same limit and nothing has dealt with it since. */
    private retryLimit(nodeId: string, key: string, stoppedAt: number): void {
        const node = this.nodes.get(nodeId);
        const chatLimit = node?.limit;

        if (!node || !chatLimit || (node.status !== 'idle' && node.status !== 'error') || chatLimit.limit.kind !== 'usage') {
            return;
        }

        const { limit, provider, account } = chatLimit;

        if (limitKey(provider, account, limit.resetsAt) !== key || (limit.resetsAt !== undefined && limit.resetsAt <= this.now()) || this.snoozed(nodeId)) {
            return;
        }

        const entry = this.attention.snapshot().find((candidate) => candidate.nodeId === nodeId);

        if (entry && entry.issuedAt >= stoppedAt && entry.readThrough >= entry.issuedAt) {
            return;
        }

        this.limitAlert(node.target, nodeId, node.title, chatLimit);
    }

    private leaveStandby(nodeId: string): void {
        for (const standby of this.limitPending.values()) {
            standby.delete(nodeId);
        }
    }

    private waitAlert(target: PushAlertContent['target'], nodeId: string, title: string): void {
        this.enqueue({ ...this.attentionContent(target, nodeId, title, this.waitBody(nodeId)), event: 'question' }, false, true);
    }

    private waitBody(nodeId: string): string {
        const node = this.nodes.get(nodeId);

        return waitText(node?.ask ?? null, node?.askedAt ?? 0, this.options.cardsOf?.(nodeId) ?? []);
    }

    /* What an alert says as it goes out: a card holds its chat before it stands, and what waits may have changed since. */
    private worded(content: PushAlertContent, wait: boolean | undefined): PushAlertContent {
        return wait ? { ...content, body: clipText(this.waitBody(content.nodeId), BODY_MAX) } : content;
    }

    private attentionContent(target: PushAlertContent['target'], nodeId: string, title: string, body: string): PushAlertContent {
        return {
            kind: 'attention',
            target,
            nodeId,
            title: clipText(title, TITLE_MAX),
            body: clipText(body, BODY_MAX),
            expiresAt: this.now() + PUSH_MAX_AGE_MS
        };
    }

    /* Pushes each warning about a node once while it stays raised; one that clears and comes back is new. */
    processAlerts(alerts: readonly ProcessAlert[]): void {
        const raised = new Set(alerts.map((alert) => alert.id));
        for (const id of this.processAlertIds) {
            if (!raised.has(id)) {
                this.processAlertIds.delete(id);
            }
        }
        for (const alert of alerts) {
            if (this.processAlertIds.has(alert.id)) {
                continue;
            }
            this.processAlertIds.add(alert.id);
            // A phone opens the node a push names, so a warning about no node has nowhere to go.
            if (alert.nodeId === null || this.snoozed(alert.nodeId)) {
                continue;
            }
            const nodeId = alert.nodeId;
            this.broadcast(
                {
                    ...this.attentionContent(
                        this.nodes.get(nodeId)?.target ?? this.options.targetOf?.(nodeId) ?? 'terminal',
                        nodeId,
                        this.titleOf(nodeId, this.nodes.get(nodeId)?.title || 'Agent'),
                        processAlertBody(alert)
                    ),
                    event: 'error'
                },
                'process'
            );
        }
    }

    private widgetState(): PushWidgetState {
        return widgetState({
            at: this.now(),
            nodes: this.activityNodes().map(({ nodeId, target, status, goesOn }) => ({
                nodeId,
                target,
                startedAt: status === 'running' || goesOn === 'agents' ? (this.nodes.get(nodeId)?.startedAt ?? null) : null,
                waits: status === 'needs-you',
                works: status === 'running' || goesOn !== undefined
            })),
            placeOf: (nodeId) => this.options.placeOf?.(nodeId) ?? null,
            parentOf: (nodeId) => this.options.parentOf?.(nodeId) ?? null,
            snoozed: (nodeId) => this.snoozed(nodeId),
            titleOf: (nodeId) => this.titleOf(nodeId, this.nodes.get(nodeId)?.title ?? 'Agent'),
            askOf: (nodeId) => {
                const node = this.nodes.get(nodeId);

                return widgetAsk(node?.ask ?? null, node?.askedAt ?? 0, this.options.cardsOf?.(nodeId) ?? []);
            },
            approvalOf: (nodeId) => this.widgetApproval(nodeId)
        });
    }

    /* Only the one thing a chat waits on, and only what a widget shows whole, so nobody allows what they could not read. */
    private widgetApproval(nodeId: string): PushWidgetApproval | null {
        const [approval, ...others] = this.approvals.get(nodeId)?.values() ?? [];
        const waits = (this.nodes.get(nodeId)?.ask?.more ?? 0) + (this.options.cardsOf?.(nodeId).length ?? 0);

        if (approval?.requestId === undefined || others.length > 0 || waits > 0 || approval.body.length > PUSH_WIDGET_APPROVAL_MAX) {
            return null;
        }

        return { nodeId, requestId: approval.requestId, text: approval.body };
    }

    private besideWidgets<Content extends object>(subscription: PushSubscribePayload, content: Content): Content & { widgets?: PushWidgetState } {
        return subscription.widgets ? withWidgets(content, this.widgetState()) : content;
    }

    /* Silent, so it waits for neither a person at a desktop nor quiet hours, which hold alerts only. */
    private async sendWidgets(sessionId: string, subscription: PushSubscribePayload, state: PushWidgetState): Promise<boolean> {
        const routing = this.routing(subscription, MACHINE_WIDGETS_NODE, this.now() + PUSH_MAX_AGE_MS);
        const { widgets, expiresAt } = withWidgets({ expiresAt: routing.expiresAt }, state);

        return (
            widgets !== undefined && (await this.sendCurrent(sessionId, subscription, this.encrypt(routing, subscription, { widgets, expiresAt }))) === 'sent'
        );
    }

    synchronizeActivities(): void {
        this.widgets.changed();

        // A snoozed wait counts as nothing at all until the snooze ends.
        const nodes = this.activityNodes().filter((node) => node.status !== 'needs-you' || !this.snoozed(node.nodeId));
        const states = nodes.map((node) => node.status);
        const agents: NonNullable<PushActivityContent['agents']> = nodes
            .filter((node) => node.status === 'running' || node.status === 'needs-you')
            .sort((left, right) => Number(right.status === 'needs-you') - Number(left.status === 'needs-you') || left.nodeId.localeCompare(right.nodeId))
            .slice(0, 2)
            .map((node) => ({
                nodeId: node.nodeId,
                target: node.target,
                title: clipText(this.titleOf(node.nodeId, node.title), 80),
                phase: node.status === 'needs-you' ? 'needs-you' : 'running',
                startedAt: this.nodes.get(node.nodeId)?.startedAt
            }));
        const runningCount = states.filter((state) => state === 'running').length;
        const attentionCount = states.filter((state) => state === 'needs-you').length;
        const active = runningCount + attentionCount > 0;
        if (active && !this.machineStartedAt) {
            this.machineStartedAt = this.now();
            this.activityRound.clear();
        }
        for (const node of nodes) {
            if (node.status === 'running' || node.status === 'needs-you') {
                this.activityRound.add(node.nodeId);
            }
        }
        const failedCount = active ? 0 : [...this.activityRound].filter((nodeId) => this.stoppedWithError(nodeId)).length;
        const activity: PushActivityContent = {
            title: clipText(this.options.machineName?.() ?? 'Ruimte', TITLE_MAX),
            phase: attentionCount ? 'needs-you' : runningCount ? 'running' : 'done',
            startedAt: this.machineStartedAt || this.now(),
            runningCount,
            attentionCount,
            ...(failedCount ? { failedCount } : {}),
            agents
        };
        if (!active) {
            this.machineStartedAt = 0;
        }
        // Preserve start/update/end order when several agents change state in the same turn.
        this.machineActivityQueue = this.machineActivityQueue
            .then(() => this.deliverMachineActivity(activity))
            .catch((error: unknown) => this.options.onError?.(error));
        this.track(this.machineActivityQueue);
    }

    private stoppedWithError(nodeId: string): boolean {
        const node = this.nodes.get(nodeId);
        return node?.cutOff === 'error' || (node?.status === 'error' && node.cutOff === null);
    }

    private async deliverMachineActivity(activity: PushActivityContent): Promise<void> {
        const active = activity.phase !== 'done';
        let refreshAt = Infinity;
        const state = JSON.stringify(activity.phase === 'done' ? { ...activity, startedAt: 0 } : activity);
        for (const { sessionId, subscription } of await this.options.auth.pushSubscriptions()) {
            if (!subscription.activities || subscription.activityScope !== 'machine') {
                this.machineActivityStates.delete(sessionId);
                continue;
            }
            // A push that starts an activity alerts, so the quiet device hears of the counts again when its hours end.
            const quiet = this.quietHoursOf(subscription);
            if (quiet) {
                this.quietHold.withholdActivity(sessionId, quiet);
                continue;
            }
            const cacheKey = JSON.stringify([subscription.handle, state]);
            const last = this.machineActivityStates.get(sessionId);
            const refresh = last?.key === cacheKey;
            if (refresh && this.now() < last.refreshAt) {
                refreshAt = Math.min(refreshAt, last.refreshAt);
                continue;
            }
            const push = this.signedActivity(this.routing(subscription, MACHINE_ACTIVITY_NODE, this.now() + PUSH_MAX_AGE_MS), activity, refresh);
            const outcome = await this.sendCurrent(sessionId, subscription, push);
            if (outcome === 'sent') {
                this.machineActivityStates.set(sessionId, { key: cacheKey, refreshAt: active ? this.now() + ACTIVITY_REFRESH_MS : Infinity });
            } else if (outcome === 'failed') {
                this.machineActivityStates.set(sessionId, { key: refresh ? cacheKey : null, refreshAt: this.now() + ACTIVITY_RETRY_MS });
            } else if (refresh) {
                // Forgotten, the same content would go out as a change, which starts an activity.
                this.machineActivityStates.set(sessionId, { key: cacheKey, refreshAt: this.now() + ACTIVITY_REFRESH_MS });
            } else {
                this.machineActivityStates.delete(sessionId);
            }
            refreshAt = Math.min(refreshAt, this.machineActivityStates.get(sessionId)?.refreshAt ?? Infinity);
        }
        this.refreshActivitiesAt(refreshAt);
    }

    private refreshActivitiesAt(at: number): void {
        this.cancelActivityRefresh?.();
        this.cancelActivityRefresh = null;

        if (at === Infinity) {
            return;
        }

        // Looked at every minute, since a timer that slept along with the machine runs late by as long.
        const delay = Math.min(Math.max(0, at - this.now()), MAX_WAIT_MS);

        this.cancelActivityRefresh = this.schedule(delay, () => {
            this.cancelActivityRefresh = null;
            this.synchronizeActivities();
        });
    }

    private enqueue(content: PushAlertContent, immediate = false, wait = false, limit?: LimitReservation): void {
        this.turnMarks.delete(content.nodeId);
        const entry = this.attention.notify(content.nodeId);
        this.tell(entry);
        if (immediate) {
            this.queueAlert(() => this.deliverAlert(content, entry.issuedAt, 'needs-you', true, { asked: true }));
        } else {
            this.dispatch({ content, issuedAt: entry.issuedAt, preference: 'needs-you', ledger: true, ...(wait ? { wait } : {}), ...(limit ? { limit } : {}) });
        }
    }

    /* Every client marks the node, while the push reaches only the devices that asked for finished turns. */
    private turnEnded(content: PushAlertContent): void {
        this.markUnread(content.nodeId, true);
        this.broadcast(content, 'turn');
    }

    /* A hidden agent stays out, since nobody opens it to take the mark off and its entries would push out those of others. */
    private markUnread(nodeId: string, turnEnded = false): void {
        if (!this.shows(nodeId)) {
            return;
        }

        if (!this.attention.isUnread(nodeId)) {
            this.turnMarks.add(nodeId);
        }

        this.tell(this.attention.notify(nodeId, turnEnded));
    }

    private stampFinished(nodeId: string): void {
        const entry = this.attention.finish(nodeId);

        if (entry) {
            this.tell(entry);
        }
    }

    /*
     * A push whose delivery does not follow the attention ledger: a finished turn or a process warning only
     * reaches the devices that asked for it.
     */
    private broadcast(content: PushAlertContent, preference: PushNotifyKind): void {
        this.dispatch({ content, issuedAt: this.now(), preference, ledger: false });
    }

    private dispatch(alert: Omit<HeldAlert, 'dueAt'>): void {
        if (!this.present()) {
            this.queueAlert(() => this.deliverAlert(this.worded(alert.content, alert.wait), alert.issuedAt, alert.preference, alert.ledger, alert));
            return;
        }
        this.held.push({ ...alert, dueAt: this.now() + holdMs(alert.content) });
        this.releaseHeld();
    }

    private present(): boolean {
        const now = this.now();
        for (const [clientId, until] of this.presentClients) {
            if (until <= now) {
                this.presentClients.delete(clientId);
            }
        }
        return this.presentClients.size > 0;
    }

    /*
     * Sends every held alert once the person left, and the ones that came due while they stay. Due at
     * the desk, a wait still unread or an approval still open goes out; a finished turn or a process
     * warning the desktop already showed goes nowhere.
     */
    private releaseHeld(): void {
        this.cancelRelease?.();
        this.cancelRelease = null;
        const present = this.present();
        const now = this.now();
        const due = present ? this.held.filter((alert) => alert.dueAt <= now) : this.held;
        this.held = present ? this.held.filter((alert) => alert.dueAt > now) : [];
        for (const alert of due) {
            const content = this.worded(alert.content, alert.wait);
            if (
                (present && !alert.ledger) ||
                (this.snoozed(content.nodeId) && !alert.asked) ||
                (alert.retries && alert.wait && !this.waiting(content.nodeId)) ||
                (content.kind === 'approval' && !this.approvals.get(content.nodeId)?.has(content.requestId ?? ''))
            ) {
                if (alert.limit) {
                    this.settleLimit(alert.limit, false);
                }

                continue;
            }
            this.queueAlert(() => this.deliverAlert(content, alert.issuedAt, alert.preference, alert.ledger, alert));
        }
        if (this.held.length === 0) {
            return;
        }
        const next = Math.min(...this.held.map((alert) => alert.dueAt), ...this.presentClients.values());
        this.cancelRelease = this.schedule(Math.max(0, next - now), () => {
            this.cancelRelease = null;
            this.releaseHeld();
        });
    }

    private queueAlert(work: () => Promise<void>): void {
        this.alertQueue = this.alertQueue.then(work).catch((error: unknown) => this.options.onError?.(error));
        this.track(this.alertQueue);
    }

    private track(work: Promise<void>): void {
        const caught = work.catch((error: unknown) => this.options.onError?.(error));
        this.pending.add(caught);
        void caught.then(() => this.pending.delete(caught));
    }

    private routing(subscription: PushSubscribePayload, nodeId: string, expiresAt: number, lane?: PushNotifyKind): PushRouting {
        const issuedAt = this.now();
        return {
            machineId: this.options.identity.id,
            handle: subscription.handle,
            id: randomBytes(32).toString('base64url'),
            issuedAt,
            expiresAt: Math.min(expiresAt, issuedAt + PUSH_MAX_AGE_MS),
            collapseId: createHash('sha256')
                .update(pushCollapseIdMessage(this.options.identity.id, nodeId, lane))
                .digest('base64url')
        };
    }

    private async deliverAlert(
        content: PushAlertContent,
        issuedAt: number,
        preference: PushNotifyKind,
        ledger: boolean,
        delivery: Delivery = {}
    ): Promise<void> {
        const { limit, sessions } = delivery;
        const failed: string[] = [];
        let sent = false;
        let withheld = false;
        let retrying = false;

        for (const [key, newest] of this.newestAlerts) {
            // An alert older than this has expired, so no retry is left to compare with.
            if (newest < this.now() - PUSH_MAX_AGE_MS) {
                this.newestAlerts.delete(key);
            }
        }

        try {
            const projectId = this.options.projectOf?.(content.nodeId) ?? null;
            for (const { sessionId, subscription } of await this.options.auth.pushSubscriptions()) {
                if (
                    (sessions !== undefined && !sessions.includes(sessionId)) ||
                    (ledger && this.attention.isRead(content.nodeId, issuedAt)) ||
                    (content.kind === 'approval' ? !subscription.approvals : !subscription.followAll && !subscription.follow.includes(content.nodeId)) ||
                    // The card shares its collapse id with the wait it causes, which would take its place on the phone, buttons and all.
                    (delivery.wait && subscription.approvals && this.approvals.get(content.nodeId)?.size) ||
                    !notifyKinds(subscription, projectId).includes(preference)
                ) {
                    continue;
                }

                if (ledger) {
                    const key = `${sessionId}:${content.nodeId}`;
                    const newest = Math.max(this.newestAlerts.get(key) ?? 0, issuedAt);

                    if (delivery.retries && newest > issuedAt) {
                        continue;
                    }

                    this.newestAlerts.set(key, newest);
                }

                // A phone that answered from its lock screen holds a socket for seconds with nobody looking, so what it missed is tried again.
                if (this.connectedSessions.has(sessionId)) {
                    failed.push(sessionId);

                    continue;
                }

                const quiet = delivery.asked ? null : this.quietHoursOf(subscription);

                if (quiet) {
                    // A finished turn or a process warning is over by the time the quiet ends; a wait, an approval or an alert the daemon raised is not.
                    if (preference === 'needs-you') {
                        this.quietHold.withhold(sessionId, quiet, {
                            content,
                            issuedAt,
                            ledger,
                            ...(delivery.wait ? { wait: true } : {}),
                            ...(limit ? { limit: limit.key } : {})
                        });
                        withheld = true;
                    }

                    continue;
                }
                // A finished turn or a process warning must never replace a wait or an approval still open on the phone.
                const lane = preference === 'needs-you' ? undefined : preference;
                const routing = { ...this.routing(subscription, content.nodeId, content.expiresAt, lane), issuedAt };
                if (routing.expiresAt <= this.now()) {
                    continue;
                }
                const filled = this.besideWidgets(subscription, { ...content, expiresAt: routing.expiresAt });
                const outcome = await this.sendCurrent(sessionId, subscription, this.encrypt(routing, subscription, filled));

                if (outcome === 'sent') {
                    sent = true;

                    if (filled.widgets) {
                        this.widgets.tell(sessionId, filled.widgets, false);
                    }
                } else if (outcome === 'failed') {
                    failed.push(sessionId);
                }
            }

            // A finished turn or a process warning is over by the time a push gets through.
            if (failed.length > 0 && preference === 'needs-you') {
                const { asked, wait, retries = 0 } = delivery;

                retrying = this.retryAlert(
                    { content, issuedAt, preference, ledger, asked, wait, sessions: failed, ...(sent || withheld ? {} : { limit }) },
                    retries
                );
            }
        } finally {
            // An alert held for the morning counts as raised, or every chat on the limit would hold its own.
            if (limit && (sent || withheld || !retrying)) {
                this.settleLimit(limit, sent || withheld);
            }
        }
    }

    /*
     * Tries an alert again for the devices it did not reach, through the held alerts, so it goes out only if it
     * still holds and a person who came to a desktop meanwhile sees it there first. False when it is given up.
     */
    private retryAlert(alert: Omit<HeldAlert, 'dueAt' | 'retries'>, retries: number): boolean {
        const delay = ALERT_RETRY_DELAYS_MS[retries];

        if (delay === undefined || this.now() + delay >= alert.content.expiresAt) {
            return false;
        }

        this.schedule(delay, () => {
            this.held.push({ ...alert, retries: retries + 1, dueAt: alert.issuedAt + (alert.asked ? 0 : holdMs(alert.content)) });
            this.releaseHeld();
        });

        return true;
    }

    private encrypt(routing: PushRouting, subscription: PushSubscribePayload, content: Parameters<typeof encryptPush>[2]): PushEnvelope {
        return encryptPush(routing, subscription.publicKey, content, (message) => this.options.identity.sign(message));
    }

    private signedActivity(routing: PushRouting, activity: PushActivityContent, updateOnly = false): PushEnvelope {
        const push: PushEnvelope = { ...routing, pushType: 'liveactivity', activity, ...(updateOnly ? { updateOnly } : {}), signature: '' };
        push.signature = this.options.identity.sign(pushMessage(push));
        return push;
    }

    private async sendCurrent(sessionId: string, subscription: PushSubscribePayload, push: PushEnvelope): Promise<SendOutcome> {
        const current = (await this.options.auth.pushSubscriptions()).find((entry) => entry.sessionId === sessionId);
        // A revoke or changed destination wins over queued delivery.
        if (!current || JSON.stringify(current.subscription) !== JSON.stringify(subscription)) {
            return 'refused';
        }

        // As for one that was connected before this alert.
        if (push.pushType === 'alert' && this.connectedSessions.has(sessionId)) {
            return 'failed';
        }

        let status: number;

        try {
            status = await (this.options.send ?? sendToAddressBook)(push);
        } catch (e) {
            // One device that cannot be reached must not keep the next one from its push.
            this.options.onError?.(e);

            return 'failed';
        }

        if (status === 401 || status === 410) {
            await this.options.auth.removePush(sessionId, subscription.handle);
        }

        if (status >= 200 && status < 300) {
            return 'sent';
        }

        return status === 429 || status >= 500 ? 'failed' : 'refused';
    }
}

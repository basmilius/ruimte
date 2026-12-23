import { useChats } from '@adecore/agents-react/state';
import type { EventMap } from '@ruimte/contracts';
import i18next from 'i18next';
import { titleHere } from '@/i18n/title-here';
import { openSidebarTarget, showSidebarProject } from '@/project/sidebar-navigation';
import { revealNode } from '@/project/views';
import { subscribeChatStatuses } from '@/state/chats';
import { currentEndpointId } from '@/state/current-endpoint';
import { seenNodeIds } from '@/state/in-sight';
import { endpointKey, endpointOfNode } from '@/state/keys';
import { useProject } from '@/state/project';
import { clientQuietState } from '@/state/quiet-hours';
import { nodeStatus, nodeWaitAsk, useSessions } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import { snoozeOf, useSnoozes } from '@/state/snooze';
import { projectSoundKey, soundFor, type SoundChoice, type SoundEvent } from '@/state/sounds';
import { useUi } from '@/state/ui';
import { projectNodes } from '@/state/view-nodes';
import { bringPromptToFront } from '@/surface/canvas/prompt-stack';
import { watchEveryMachine } from '@/workspace/connections';
import { claimAnnouncement, playEventSound, playSound } from './sounds';
import { mayNotify, raiseNotification } from './system-notification';
import { waitAskLine } from './wait-ask';

/*
 * Nothing is announced about a node somebody is already looking at. The question is per node, not per
 * window: a chat on a view behind the one you are reading is as unseen as one in a window behind it.
 */
function canNotify(nodeId: string, seen: ReadonlySet<string>): boolean {
    return mayNotify() && !seen.has(nodeId);
}

/*
 * Clicking any of these brings the window up and goes to the node, in whichever view it lives. Every one is
 * silent to the system: the sound is the client's own, so it is the same on every computer.
 */
function notify(nodeId: string, title: string, body: string, reveal?: () => void): Notification {
    return raiseNotification(title, { body, silent: true }, () => {
        if (reveal) {
            reveal();

            return;
        }

        revealNode(nodeId);
        bringPromptToFront(nodeId);
    });
}

export function notifyRequested(endpointId: string, alert: EventMap['push.notification']): void {
    if (!mayNotify() || !useSettings.getState().notifyEvents.alert || (endpointId === currentEndpointId() && seenNodeIds().has(alert.nodeId))) {
        return;
    }

    // Every window hears this alert, so one claims it. The text is part of the claim, so a second alert
    // of the same node within the second a claim is held is still announced.
    void claimAnnouncement(`ruimte-requested-${endpointId}-${alert.nodeId}-${alert.body}`)
        .then((claimed) => {
            if (!claimed) {
                return;
            }

            notify(alert.nodeId, alert.title, alert.body, () => {
                void openSidebarTarget({ endpointId, projectId: alert.projectId, viewId: alert.viewId, nodeId: alert.nodeId });
            });
            playEventSound('alert', { endpointId, projectId: alert.projectId });
        })
        .catch((e: unknown) => console.warn('An alert was not announced', e));
}

/*
 * What an extension's `server/` tells the person, always under the name of the extension. Nobody asked for it, so unlike a
 * requested alert it stays away in quiet hours, and nothing brings it back when they end.
 */
export function notifyFromExtension(endpointId: string, notice: EventMap['extension.notification'], now: number): void {
    const settings = useSettings.getState();
    const { id, name, projectId, viewId, nodeId, panel, title, body } = notice;
    const about = nodeId ?? viewId;
    const seen = about !== undefined && endpointId === currentEndpointId() && seenNodeIds().has(about);

    if (!mayNotify() || !settings.notifyEvents.alert || clientQuietState(settings, now).quiet || seen) {
        return;
    }

    void claimAnnouncement(`ruimte-extension-${endpointId}-${id}-${about ?? panel ?? projectId}-${title}-${body}`)
        .then((claimed) => {
            if (!claimed) {
                return;
            }

            // The system shows it under Ruimte's own icon, and an extension picks its name itself.
            raiseNotification(
                i18next.t('shell:notifications.fromExtension', { name, title: titleHere(notice) }),
                { body: titleHere({ title: body, titles: notice.bodies }), silent: true },
                () => {
                    void openNotice(endpointId, notice);
                }
            );
            playEventSound('alert', { endpointId, projectId });
        })
        .catch((e: unknown) => console.warn('A notification of an extension was not shown', e));
}

/* The project a notification of an extension is about, and in it the view, the node or the extension's own panel it names. */
async function openNotice(endpointId: string, { id, projectId, viewId, nodeId, panel }: EventMap['extension.notification']): Promise<void> {
    if (viewId !== undefined) {
        await openSidebarTarget({ endpointId, projectId, viewId, nodeId });

        return;
    }

    if ((await showSidebarProject(endpointId, projectId)) && panel !== undefined) {
        useUi.getState().setPanel({ open: true, kind: `extension:${id}/${panel}` });
    }
}

/* The sound an event makes in the project this window shows, or null for none. */
function soundHere(event: SoundEvent): SoundChoice | null {
    const { current, currentEndpointId: endpointId } = useProject.getState();

    return soundFor(useSettings.getState(), event, current === null || endpointId === null ? null : projectSoundKey(endpointId, current.projectId));
}

/* What a turn that stopped is announced as. The daemon tells a phone the same three apart (`push/service.ts`). */
function stopEvent(status: string | undefined, usageLimited: boolean): SoundEvent | null {
    if (status !== 'idle' && status !== 'error') {
        return null;
    }

    if (usageLimited) {
        return 'limit';
    }

    return status === 'error' ? 'error' : 'finished';
}

/* A machine that keeps the snoozes may end one by its own clock a little before this one gets there. */
const CLOCK_SLACK_MS = 5_000;

// Concurrent approvals must settle first: a line that changes closes the banner and raises a new one.
const WAIT_SETTLE_MS = 1_000;

// A timer holds at most this long; a longer wait comes back to the clock and arms again.
const MAX_TIMER_MS = 2_000_000_000;

/*
 * Notify once while a hidden node needs input, then withdraw when it resumes. A snoozed wait reads as no
 * wait, so a snooze that runs out is a new one and announces itself; one that ended before its time was
 * a person's own doing (here or on another client), and stays quiet. Quiet hours read the same way, and
 * one timer on their end announces what still waits. Counts, the queue and the marks stay as they are.
 *
 * Each of these is raised only while its event is on in the settings, and sounds only in a pack that
 * has a sound for it.
 */
export function startAgentNotifications(now: () => number = Date.now): () => void {
    const shown = new Map<string, Notification>();
    const lines = new Map<string, string>();
    const stopped = new Map<string, Notification>();
    const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; ready: boolean; sound: SoundChoice | null }>();
    let previous = new Map<string, string | undefined>();
    /* When the snooze on each node that was snoozed at the last pass runs out. */
    let asleep = new Map<string, number>();

    const askOnce = (): void => {
        if ('Notification' in window && Notification.permission === 'default') {
            void Notification.requestPermission();
        }
    };
    // Browsers only grant permission from a gesture; the first click anywhere is that gesture.
    window.addEventListener('pointerdown', askOnce, { once: true });

    const cancelPending = (nodeId: string): void => {
        const waiting = pending.get(nodeId);

        if (waiting) {
            clearTimeout(waiting.timer);
            pending.delete(nodeId);
        }
    };

    let quietTimer: ReturnType<typeof setTimeout> | null = null;
    let quietTimerAt: number | null = null;

    const armQuietTimer = (changesAt: number | null): void => {
        if (changesAt === quietTimerAt) {
            return;
        }

        if (quietTimer !== null) {
            clearTimeout(quietTimer);
            quietTimer = null;
        }

        quietTimerAt = changesAt;

        if (changesAt !== null) {
            quietTimer = setTimeout(
                () => {
                    quietTimer = null;
                    quietTimerAt = null;
                    check();
                },
                Math.min(Math.max(0, changesAt - now()), MAX_TIMER_MS)
            );
        }
    };

    const check = (): void => {
        const nodes = projectNodes();
        const seen = seenNodeIds();
        const endpointId = currentEndpointId();
        const sessions = useSessions.getState().byKey;
        const chats = useChats.getState().statusByKey;
        const settings = useSettings.getState();
        const snoozes = useSnoozes.getState().byKey;
        const quiet = clientQuietState(settings, now());
        const current = new Map<string, string | undefined>();
        const sleeping = new Map<string, number>();

        armQuietTimer(quiet.changesAt);

        for (const node of nodes) {
            const until = snoozeOf(snoozes, endpointOfNode(node, endpointId), node.id);
            if (until !== null) {
                sleeping.set(node.id, until);
            }
            const status = until === null && !quiet.quiet ? nodeStatus(node, sessions, chats, endpointId) : undefined;
            const endedEarly = status === 'needs-you' && (asleep.get(node.id) ?? 0) - now() > CLOCK_SLACK_MS;
            current.set(node.id, status);

            if (status === 'running') {
                stopped.get(node.id)?.close();
                stopped.delete(node.id);
            }

            const limit = chats[endpointKey(endpointOfNode(node, endpointId), node.id)]?.info.limit;
            const event = previous.get(node.id) === 'running' ? stopEvent(status, limit?.kind === 'usage') : null;

            if (event !== null && settings.notifyEvents[event] && canNotify(node.id, seen)) {
                const sound = soundHere(event);

                stopped.set(node.id, notify(node.id, node.title, i18next.t(`shell:notifications.${event}`)));

                if (sound !== null) {
                    playSound(sound);
                }
            }

            if (status !== 'needs-you') {
                cancelPending(node.id);
                shown.get(node.id)?.close();
                shown.delete(node.id);
                lines.delete(node.id);
                continue;
            }

            const ask = nodeWaitAsk(node, sessions, chats, endpointId);
            const line = ask ? waitAskLine(ask) : i18next.t('shell:notifications.needsYou');
            const mayAsk = settings.notifyEvents.question && canNotify(node.id, seen);
            // The request can land after the status, or a second one join it: the notification follows, without a second sound.
            if (shown.has(node.id)) {
                if (lines.get(node.id) !== line && mayAsk) {
                    shown.get(node.id)?.close();
                    shown.set(node.id, notify(node.id, node.title, line));
                    lines.set(node.id, line);
                }
                continue;
            }
            if (endedEarly || !mayAsk) {
                cancelPending(node.id);
                continue;
            }

            const waiting = pending.get(node.id);

            if (waiting) {
                if (waiting.ready) {
                    pending.delete(node.id);
                    shown.set(node.id, notify(node.id, node.title, line));
                    lines.set(node.id, line);

                    if (waiting.sound !== null) {
                        playSound(waiting.sound);
                    }
                }

                continue;
            }

            if (previous.get(node.id) === 'needs-you') {
                continue;
            }

            const timer = setTimeout(() => {
                const scheduled = pending.get(node.id);

                if (scheduled?.timer === timer) {
                    scheduled.ready = true;
                    check();
                }
            }, WAIT_SETTLE_MS);

            pending.set(node.id, { timer, ready: false, sound: soundHere('question') });
        }

        for (const nodeId of pending.keys()) {
            if (!current.has(nodeId)) {
                cancelPending(nodeId);
            }
        }

        previous = current;
        asleep = sleeping;
    };

    const offSessions = useSessions.subscribe(check);
    const offChats = subscribeChatStatuses(check);
    const offSettings = useSettings.subscribe(check);
    const offSnoozes = useSnoozes.subscribe(check);
    const offPush = watchEveryMachine((endpointId, transport) => transport.on('push.notification', (alert) => notifyRequested(endpointId, alert)));
    const offExtensions = watchEveryMachine((endpointId, transport) =>
        transport.on('extension.notification', (notice) => notifyFromExtension(endpointId, notice, now()))
    );
    return () => {
        offExtensions();
        window.removeEventListener('pointerdown', askOnce);
        offPush();
        offSessions();
        offChats();
        offSettings();
        offSnoozes();
        armQuietTimer(null);

        for (const nodeId of pending.keys()) {
            cancelPending(nodeId);
        }
    };
}

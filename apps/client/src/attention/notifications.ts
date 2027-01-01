import type { EventMap } from '@ruimte/contracts';
import i18next from 'i18next';
import { titleHere } from '@/i18n/title-here';
import { openSidebarTarget, showSidebarProject } from '@/project/sidebar-navigation';
import { watchSidebarMachine } from '@/project/sidebar-projects';
import { revealNode } from '@/project/views';
import { goHome } from '@/project/windows';
import { subscribeChatStatuses } from '@/state/chats';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument, viewOfNode } from '@/state/document';
import { endpointById } from '@/state/endpoints';
import { isHomeChat, useHome } from '@/state/home';
import { seenNodeIds } from '@/state/in-sight';
import { endpointKey, splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { clientQuietState } from '@/state/quiet-hours';
import { useRoutineLists } from '@/state/routine-lists';
import { useSessions } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import { useSnoozes } from '@/state/snooze';
import { soundFor, type SoundChoice, type SoundEvent } from '@/state/sounds';
import { useTasks } from '@/state/tasks';
import { useUi } from '@/state/ui';
import { nodesOfView, projectNodes } from '@/state/view-nodes';
import { waitAskLine } from '@/state/wait-ask';
import { auxWindowId } from '@/state/window-target';
import { bringPromptToFront } from '@/surface/canvas/prompt-stack';
import { watchPool } from '@/transport/pool-watch';
import { watchEveryMachine } from '@/workspace/connections';
import { announcedNodes, type AnnouncedNode } from './announced-nodes';
import { claimAnnouncement, playEventSound, playSound } from './sounds';
import { mayNotify, raiseNotification } from './system-notification';
import { holdWindowProjects, isHomeLeftToAnotherWindow, isLeftToAnotherWindow, isNodeLeftToAnotherWindow } from './window-projects';

/* Silent to the system: the sound is the client's own, so it is the same on every computer. */
function notify(title: string, body: string, reveal: () => void): Notification {
    return raiseNotification(title, { body, silent: true }, reveal);
}

/* Home as the chat stands on it. Another one may be there now: of a machine a person set it to, or of one Home was kept on as well. */
function openHomeOf(endpointId: string): void {
    const { chats, machine, pickMachine } = useHome.getState();
    const isSetElsewhere = machine !== null && machine !== endpointId;

    if (isSetElsewhere || Object.keys(chats).some((other) => other !== endpointId)) {
        pickMachine(endpointId);
    }

    void goHome();
}

function notifyOfNode(node: AnnouncedNode, body: string): Notification {
    const { id, key, project, run } = node.parent ?? node;

    if (node.ofHome) {
        return notify(node.title, body, () => openHomeOf(splitKey(key).endpointId));
    }

    if (run !== undefined && project !== null) {
        return notify(node.title, body, () => void openSidebarTarget({ ...project, viewId: '', run }));
    }

    const viewId = node.viewId ?? viewOfNode(useDocument.getState().views, nodesOfView, id)?.id;

    return notify(node.title, body, () => {
        const { current, currentEndpointId: endpointId } = useProject.getState();

        if (project === null || viewId === undefined || (endpointId === project.endpointId && current?.projectId === project.projectId)) {
            revealNode(id);
            bringPromptToFront(id);

            return;
        }

        void openSidebarTarget({ ...project, viewId, nodeId: id }).then(() => {
            if (projectNodes().some((shown) => shown.id === id)) {
                bringPromptToFront(id);
            }
        });
    });
}

export function notifyRequested(endpointId: string, alert: EventMap['push.notification']): void {
    if (!mayNotify() || !useSettings.getState().notifyEvents.alert || (endpointId === currentEndpointId() && seenNodeIds().has(alert.nodeId))) {
        return;
    }

    // An auxiliary window never shows Home, so it leaves this to a window that can.
    if (auxWindowId() !== null && isHomeChat(endpointId, alert.nodeId)) {
        return;
    }

    // Every window hears this alert, so one claims it. The text is part of the claim, so a second alert
    // of the same node within the second a claim is held is still announced.
    void claimAnnouncement(`ruimte-requested-${endpointId}-${alert.nodeId}-${alert.body}`)
        .then((claimed) => {
            if (!claimed) {
                return;
            }

            notify(alert.title, alert.body, () => {
                if (isHomeChat(endpointId, alert.nodeId)) {
                    openHomeOf(endpointId);

                    return;
                }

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

    // An auxiliary window has no panels and no project of its own to show, so it leaves this to a window that does.
    if (auxWindowId() !== null && viewId === undefined) {
        return;
    }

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

function soundOf(event: SoundEvent, { project }: AnnouncedNode): SoundChoice | null {
    return soundFor(useSettings.getState(), event, project === null ? null : endpointKey(project.endpointId, project.projectId));
}

/* What a turn that stopped is announced as. The daemon tells a phone the same three apart (`push/service.ts`). */
function stopEvent({ stop }: AnnouncedNode, status: string | undefined): SoundEvent | null {
    if (status !== 'idle' && status !== 'error') {
        return null;
    }

    if (stop === 'usage') {
        return 'limit';
    }

    // An overload passes by itself, so only its text differs from a finished turn.
    return stop === 'error' || (stop === null && status === 'error') ? 'error' : 'finished';
}

/* A machine that keeps the snoozes may end one by its own clock a little before this one gets there. */
const CLOCK_SLACK_MS = 5_000;

// Concurrent approvals must settle first: a line that changes closes the banner and raises a new one.
const WAIT_SETTLE_MS = 1_000;

// A hidden window runs its timers up to a second late, and more than one stands between a wait and its notification.
const WAIT_CLAIM_MS = 5_000;

// A timer holds at most this long; a longer wait comes back to the clock and arms again.
const MAX_TIMER_MS = 2_000_000_000;

/*
 * Notify once while a hidden node of any open project needs input, then withdraw when it resumes. A snoozed wait reads
 * as no wait, so a snooze that runs out is a new one and announces itself; one that ended before its time was a
 * person's own doing (here or on another client), and stays quiet. Quiet hours read the same way, and one timer on
 * their end announces what still waits.
 *
 * Of several windows one raises it: one that shows the project, else one that has it as a tab.
 */
export function startAgentNotifications(now: () => number = Date.now): () => void {
    const shown = new Map<string, Notification>();
    const lines = new Map<string, string>();
    const stopped = new Map<string, Notification>();
    const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; ready: boolean; sound: SoundChoice | null }>();
    let previous = new Map<string, string | undefined>();
    let ended = false;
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

    const raiseOnce = async (node: AnnouncedNode, tag: string, stands: () => boolean, raise: () => void, holdMs?: number): Promise<void> => {
        const { here, ofHome, project } = node;
        const place = node.parent ?? node;

        // Only the window that shows the node, or Home, knows whether a person is looking at it.
        const isLeft = (): Promise<boolean> | boolean => {
            if (ofHome) {
                return !here && isHomeLeftToAnotherWindow(splitKey(place.key).endpointId);
            }

            return project !== null && (here ? isNodeLeftToAnotherWindow(place.id, project) : isLeftToAnotherWindow(project, place.run !== undefined));
        };

        if (await isLeft()) {
            return;
        }

        // The node may have moved on while the claim was out.
        if ((await claimAnnouncement(`ruimte-${tag}`, holdMs)) && !ended && stands()) {
            raise();
        }
    };

    const announce = (...announcement: Parameters<typeof raiseOnce>): void => {
        void raiseOnce(...announcement).catch((e: unknown) => console.warn('An agent was not announced', e));
    };

    const check = (): void => {
        const seen = seenNodeIds();
        const settings = useSettings.getState();
        const snoozes = useSnoozes.getState().byKey;
        const quiet = clientQuietState(settings, now());
        const current = new Map<string, string | undefined>();
        const sleeping = new Map<string, number>();

        armQuietTimer(quiet.changesAt);

        for (const node of announcedNodes()) {
            const { key } = node;
            // A sub-agent in no view waits where its agent stands, so it is seen there, and put aside there or by itself.
            const place = node.parent ?? node;
            const until = Math.max(snoozes[key] ?? 0, snoozes[place.key] ?? 0) || null;
            if (until !== null) {
                sleeping.set(key, until);
            }
            const status = until === null && !quiet.quiet ? node.status : undefined;
            const endedEarly = status === 'needs-you' && (asleep.get(key) ?? 0) - now() > CLOCK_SLACK_MS;
            // What another project was at when this window first heard of it is no news, or every start would announce it all.
            const before = node.here || previous.has(key) ? previous.get(key) : status;
            // Nothing is announced about a node somebody is already looking at. A chat on a view behind the one you are
            // reading is as unseen as one in a window behind it, and so is a sub-agent whose question the chat in front leaves out.
            const visible = node.here && seen.has(place.id) && node.asksInParent !== false;
            current.set(key, status);

            if (status === 'running') {
                stopped.get(key)?.close();
                stopped.delete(key);
            }

            const event = before === 'running' ? stopEvent(node, status) : null;

            if (event !== null && settings.notifyEvents[event] && mayNotify() && !visible) {
                const sound = soundOf(event, node);

                announce(
                    node,
                    // The turn is in it, so a quick next one is not taken for the same news in another window.
                    `${event}-${key}-${node.turn}`,
                    () => previous.get(key) === status,
                    () => {
                        stopped.set(key, notifyOfNode(node, i18next.t(`shell:notifications.${node.stop === 'overload' ? 'overload' : event}`)));

                        if (sound !== null) {
                            playSound(sound);
                        }
                    }
                );
            }

            if (status !== 'needs-you') {
                cancelPending(key);
                shown.get(key)?.close();
                shown.delete(key);
                lines.delete(key);
                continue;
            }

            const said = node.asksWithStatus ? undefined : lines.get(key);
            const line = node.ask ? waitAskLine(node.ask) : (said ?? i18next.t('shell:notifications.needsYou'));
            const mayAsk = settings.notifyEvents.question && mayNotify() && !visible;
            // The request can land after the status, or a second one join it: the notification follows, without a second sound.
            if (shown.has(key)) {
                if (lines.get(key) !== line && mayAsk) {
                    shown.get(key)?.close();
                    shown.set(key, notifyOfNode(node, line));
                    lines.set(key, line);
                }
                continue;
            }
            if (endedEarly || !mayAsk) {
                cancelPending(key);
                continue;
            }

            const waiting = pending.get(key);

            if (waiting) {
                if (waiting.ready) {
                    pending.delete(key);
                    announce(
                        node,
                        // The date tells one wait from the next, so holding this claim keeps no later wait quiet.
                        `question-${key}-${node.waitingSince}`,
                        () => previous.get(key) === 'needs-you',
                        () => {
                            shown.set(key, notifyOfNode(node, line));
                            lines.set(key, line);

                            if (waiting.sound !== null) {
                                playSound(waiting.sound);
                            }
                        },
                        WAIT_CLAIM_MS
                    );
                }

                continue;
            }

            if (before === 'needs-you') {
                continue;
            }

            const timer = setTimeout(() => {
                const scheduled = pending.get(key);

                if (scheduled?.timer === timer) {
                    scheduled.ready = true;
                    check();
                }
            }, WAIT_SETTLE_MS);

            pending.set(key, { timer, ready: false, sound: soundOf('question', node) });
        }

        for (const key of previous.keys()) {
            if (!current.has(key)) {
                cancelPending(key);
                stopped.get(key)?.close();
                stopped.delete(key);
                // The entry stays, so a node that comes back in the same wait is not announced twice.
                shown.get(key)?.close();
            }
        }

        previous = current;
        asleep = sleeping;
    };

    let checkDue = false;

    /* A machine answers with every chat it has, one status after the other, and one look after the last says the same. */
    const checkAfterBatch = (): void => {
        if (checkDue) {
            return;
        }

        checkDue = true;

        queueMicrotask(() => {
            checkDue = false;

            if (!ended) {
                check();
            }
        });
    };

    const offSessions = useSessions.subscribe(check);
    const offChats = subscribeChatStatuses(checkAfterBatch);
    const offSettings = useSettings.subscribe(check);
    const offSnoozes = useSnoozes.subscribe(check);
    const offHome = useHome.subscribe(check);
    const offTasks = useTasks.subscribe(check);
    const offRoutines = useRoutineLists.subscribe(check);
    const offProjects = holdWindowProjects();
    const offMachines = watchPool((_link, endpointId) => {
        const endpoint = auxWindowId() === null ? endpointById(endpointId) : null;

        return { subscriptions: endpoint ? [watchSidebarMachine(endpoint, check, false)] : [] };
    });
    const offPush = watchEveryMachine((endpointId, transport) => transport.on('push.notification', (alert) => notifyRequested(endpointId, alert)));
    const offExtensions = watchEveryMachine((endpointId, transport) =>
        transport.on('extension.notification', (notice) => notifyFromExtension(endpointId, notice, now()))
    );
    return () => {
        offExtensions();
        ended = true;
        window.removeEventListener('pointerdown', askOnce);
        offHome();
        offTasks();
        offRoutines();
        offProjects();
        offMachines();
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

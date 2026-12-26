import { formatDuration } from '@adecore/ui/format';
import type { LaunchStatus } from '@ruimte/contracts';
import i18next from 'i18next';
import { mayNotify, raiseNotification } from '@/attention/system-notification';
import { projectOnScreen, showLaunchOutput, startLaunch } from '@/launches/actions';
import { useLaunches } from '@/launches/state';
import { endpointKey } from '@/state/keys';
import { defaultProjectStore } from '@/state/project';
import { useToasts } from '@/state/toasts';
import { transportFor } from '@/transport';
import { fireAndForget } from '@/transport-api/transport';
import { watchPool } from '@/transport/pool-watch';

/* Asks the machine for the launches of a project; `useLaunches` holds them once it answered. */
export function readLaunches(endpointId: string, projectId: string): void {
    void fireAndForget(
        'launches.read',
        transportFor(endpointId)
            ?.request('launches.read', { projectId })
            .then((document) => useLaunches.getState().setDocument(endpointId, projectId, document))
    );
}

const FAILED_TOAST = 'launch-failed:';

/* The failure notification of each launch, closed before the next failure of that launch raises its own. */
const failureNotifications = new Map<string, Notification>();

function launchName(endpointId: string, status: LaunchStatus): string {
    const document = useLaunches.getState().documents[endpointKey(endpointId, status.projectId)];
    return document?.launches.find((launch) => launch.id === status.launchId)?.name ?? status.launchId;
}

/* Only a launch that went down by itself says so; one a person or an agent stopped is expected to end. */
function announceFailure(endpointId: string, previous: LaunchStatus | undefined, status: LaunchStatus): void {
    const failed = status.state === 'exited' && previous?.state !== 'exited' && !status.stopped && status.exitCode !== 0;
    const open = projectOnScreen();
    if (!failed || open === null || open.endpointId !== endpointId || open.projectId !== status.projectId) {
        return;
    }
    const title = i18next.t('launches:failed.title', { name: launchName(endpointId, status) });
    const description = i18next.t('launches:failed.description', {
        code: status.exitCode ?? '?',
        duration: formatDuration((status.endedAt ?? Date.now()) - status.startedAt)
    });
    const owner = { endpointId, projectId: status.projectId };
    const id = `${FAILED_TOAST}${endpointId}:${status.projectId}:${status.launchId}`;
    const show = (): void => showLaunchOutput(status.launchId, owner);
    const again = (): void => {
        useToasts.getState().dismiss(id);
        void startLaunch(status.launchId, { owner });
    };
    useToasts.getState().show({
        id,
        kind: 'error',
        title,
        description,
        actions: [
            { label: i18next.t('launches:showOutput'), run: show },
            { label: i18next.t('launches:failed.again'), run: again }
        ]
    });
    if (document.hasFocus() || !mayNotify()) {
        return;
    }

    failureNotifications.get(id)?.close();
    failureNotifications.set(id, raiseNotification(title, { body: description }, show));
}

/*
 * What runs on every machine this client holds a socket for, and the launches of the project on
 * screen. The daemon pushes each change to every socket; a socket that opens asks once, since what
 * changed while it was closed was pushed to nobody.
 */
export function startLaunchWatch(): () => void {
    // The project on screen a link read as the watch started, which the first follow does not ask again.
    let starting = true;
    let readAtStart: string | null = null;
    const offPool = watchPool((link, endpointId) => ({
        onOpen: () => {
            // A failed ask leaves the list as it was; the next open link asks again.
            void fireAndForget(
                'launch.list',
                link.request('launch.list', {}).then((result) => useLaunches.getState().setList(endpointId, result.launches))
            );
            const open = projectOnScreen();
            if (open !== null && open.endpointId === endpointId) {
                readLaunches(endpointId, open.projectId);

                if (starting) {
                    readAtStart = endpointKey(endpointId, open.projectId);
                }
            }
        },
        subscriptions: [
            link.on('launch.status', (status) => {
                const previous = useLaunches.getState().statuses[endpointKey(endpointId, status.projectId)]?.[status.launchId];
                useLaunches.getState().setStatus(endpointId, status);
                announceFailure(endpointId, previous, status);
            }),
            link.on('launches.changed', (payload) => useLaunches.getState().setDocument(endpointId, payload.projectId, payload.document))
        ]
    }));
    let last: string | null = null;
    const follow = (): void => {
        const open = projectOnScreen();
        const key = open === null ? null : endpointKey(open.endpointId, open.projectId);
        if (key === last) {
            return;
        }
        last = key;
        // What was asked or offered about the project before acts on nothing once this one is on screen.
        useLaunches.getState().setAsk(null);
        for (const toast of useToasts.getState().toasts) {
            if (toast.id.startsWith(FAILED_TOAST)) {
                useToasts.getState().dismiss(toast.id);
            }
        }
        if (open !== null && key !== readAtStart) {
            readLaunches(open.endpointId, open.projectId);
        }
    };
    follow();
    starting = false;
    readAtStart = null;
    const offProject = defaultProjectStore.subscribe(follow);
    return () => {
        offPool();
        offProject();
    };
}

import type { ExtensionWatchPayload } from '@ruimte/contracts';
import { HeldWatches } from '@/controllers/held-watches';
import { extensionRequest } from '@/extensions/machine-request';
import { currentEndpointId } from '@/state/current-endpoint';
import { useEndpoints } from '@/state/endpoints';
import { useProject } from '@/state/project';
import { machineTransport, type Transport } from '@/transport';
import { machineAnswers } from '@/transport/features';
import { useWindow } from '@/workspace/window';
import type { ProjectEvents } from '../../../../packages/extension/project';

export type MachineEvent = ExtensionWatchPayload['event'];

/* What the extensions of this window follow on a machine, counted, and asked for again on a link that came back. */
class EventWatches extends HeldWatches {
    protected ask(link: Transport, watch: string): Promise<unknown> {
        return extensionRequest(link, 'extension.watch', JSON.parse(watch) as ExtensionWatchPayload);
    }

    protected unask(link: Transport, watch: string): Promise<unknown> {
        // A machine that is gone, or never knew these events, has nothing left to let go.
        if (!machineAnswers(link.connection, 'extension.unwatch')) {
            return Promise.resolve();
        }

        return extensionRequest(link, 'extension.unwatch', JSON.parse(watch) as ExtensionWatchPayload);
    }
}

const watches = new EventWatches(machineTransport);

/*
 * Follows an event only the machine knows the moment of, for the project in front and the next one after it. A machine from
 * before these events says none.
 */
export function onMachineEvent<Name extends MachineEvent>(id: string, event: Name, listener: (payload: ProjectEvents[Name]) => void): () => void {
    let following = { projectId: null as string | null, endpointId: '' };
    let stopFollowing = (): void => undefined;
    const follow = (): void => {
        const endpointId = currentEndpointId();
        const projectId = useProject.getState().current?.projectId ?? null;

        if (following.projectId === projectId && following.endpointId === endpointId) {
            return;
        }

        stopFollowing();
        stopFollowing = () => undefined;
        following = { projectId, endpointId };

        if (projectId === null) {
            return;
        }

        const stopListening = machineTransport(endpointId).on('extension.projectEvent', (said) => {
            if (said.id === id && said.name === event && said.projectId === projectId) {
                // The machine sends what `ProjectEvents` says of this event; the wire leaves it open for the next one.
                listener(said.payload as unknown as ProjectEvents[Name]);
            }
        });
        const watch = watches.watch(endpointId, JSON.stringify({ id, projectId, event } satisfies ExtensionWatchPayload));

        stopFollowing = () => {
            stopListening();
            watch.release();
        };
    };

    follow();

    const stops = [useProject.subscribe(follow), useWindow.subscribe(follow), useEndpoints.subscribe(follow)];

    return () => {
        stops.forEach((stop) => stop());
        stopFollowing();
    };
}

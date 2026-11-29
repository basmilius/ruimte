import { desktop } from '@/desktop/bridge';
import { followDevLinks, syncExtensions } from '@/extensions/loader';
import { extensionRequest } from '@/extensions/machine-request';
import { useEndpoints } from '@/state/endpoints';
import { isThisMachine } from '@/state/local-machine';
import { IS_STATION } from '@/station';
import type { Transport } from '@/transport';
import { fireAndForget } from '@/transport-api/transport';
import { hostLink, watchHostLink } from '@/transport/host-transport';
import { watchPool } from '@/transport/pool-watch';

export function startExtensions(): () => void {
    void syncExtensions();

    // Station runs what the machine of this window has, so another machine in the pool changes nothing.
    const stopFollowing = IS_STATION
        ? useEndpoints.subscribe((state, before) => {
              if (state.activeId !== before.activeId) {
                  void syncExtensions();
              }
          })
        : undefined;
    const stopWatching = watchPool((link: Transport, endpointId: string) => {
        const follow = (): void => {
            if (IS_STATION) {
                if (endpointId === useEndpoints.getState().activeId) {
                    void syncExtensions();
                }
            } else if (isThisMachine(endpointId)) {
                // A machine without extensions links none, and a link that fails is tried again on the next change.
                void fireAndForget(
                    'extensionRequest',
                    extensionRequest(link, 'extension.list', {}).then(({ extensions }) => followDevLinks(extensions))
                );
            }
        };

        return { onOpen: follow, subscriptions: [link.on('extension.changed', follow)] };
    });

    // Another window installed, removed or turned one off in the shell; this one may be on no machine to hear it otherwise.
    const stopShell = desktop()?.extensions?.onChanged?.(() => void syncExtensions());
    // Without a machine of its own, the quiet one beside the app holds the dev links and the built-ins of this computer.
    const hostFollows: (() => void)[] = [];
    const stopHostLink = watchHostLink((link) => {
        const follow = (): void =>
            void fireAndForget(
                'extensionRequest',
                extensionRequest(link, 'extension.list', {}).then(({ extensions }) => followDevLinks(extensions, true))
            );

        hostFollows.push(
            link.on('extension.changed', follow),
            link.subscribeStatus((status) => {
                if (status === 'open') {
                    follow();
                }
            })
        );

        if (link.status === 'open') {
            follow();
        }
    });
    const stopHost = (): void => {
        stopHostLink();
        hostFollows.splice(0).forEach((stop) => stop());
    };

    // A host that runs already is reached now; one that does not is not started for a list.
    void hostLink();

    return () => {
        stopFollowing?.();
        stopWatching();
        stopShell?.();
        stopHost();
    };
}

import { DOCK_PROJECT_LIMIT, type DockMenu } from '@ruimte/desktop-bridge';
import i18next from 'i18next';
import { useEffect } from 'react';
import { openableRows, recentProjects } from '@/clients/project/list';
import { desktop } from '@/desktop/bridge';
import { openProjectAction } from '@/project/open-actions';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey, splitKey } from '@/state/keys';
import { isThisMachine, listedEndpoints } from '@/state/local-machine';
import { useProjectList } from '@/state/project-list';

function dockMenu(): DockMenu {
    const endpoints = listedEndpoints(useEndpoints.getState().endpoints);
    const rows = openableRows(recentProjects(useProjectList.getState().projects, endpoints, []));

    return {
        projects: rows.slice(0, DOCK_PROJECT_LIMIT).map(({ endpointId, machineLabel, summary }) => ({
            key: endpointKey(endpointId, summary.projectId),
            label: endpoints.length < 2 || isThisMachine(endpointId) ? summary.name : `${summary.name} (${machineLabel})`
        })),
        newWindow: i18next.t('shell:menu.newWindow')
    };
}

/* Keeps the menu of the Dock icon in step with the recent projects, and opens the one a person picks there. */
export function useDockMenu(): void {
    useEffect(() => {
        const bridge = desktop();
        const setDockMenu = bridge?.setDockMenu;

        if (!bridge || !setDockMenu) {
            return;
        }

        let sent = '';

        const send = (): void => {
            const menu = dockMenu();
            const text = JSON.stringify(menu);

            if (text !== sent) {
                sent = text;
                setDockMenu(menu);
            }
        };

        const unsubscribes = [
            // Before the first menu goes out, since the shell takes that as the sign that this page listens.
            bridge.onDockProject?.((key) => {
                const { endpointId, id } = splitKey(key);
                openProjectAction(endpointId, id);
            }) ?? (() => undefined),
            useProjectList.subscribe(send),
            useEndpoints.subscribe(send)
        ];

        i18next.on('languageChanged', send);
        send();

        return () => {
            i18next.off('languageChanged', send);

            for (const unsubscribe of unsubscribes) {
                unsubscribe();
            }
        };
    }, []);
}

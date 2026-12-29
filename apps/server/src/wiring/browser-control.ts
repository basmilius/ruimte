import type { BrowserControlTarget } from '@ruimte/contracts';
import type { AuthStore } from '../auth/auth-store.ts';
import { BrowserControlStore } from '../browser/control-store.ts';
import { BrowserControl } from '../browser/control.ts';
import { errorText } from '../error-text.ts';
import type { NodeLifecycle } from '../node-lifecycle.ts';
import type { ProjectStore } from '../projects/project-store.ts';

function locationOf(store: ProjectStore, machineId: string, target: BrowserControlTarget): string | null {
    const { projectId, kind, id } = target;
    const project = store.index.designSidesOf(projectId);
    const folder = store.index.folderOf(projectId);
    if (!project || folder === null || store.remote.nodesOf(projectId)[id] !== undefined) {
        return null;
    }
    const matches: Array<string | null> = [];
    for (const view of project.views) {
        const shared = project.shared.includes(view.id);
        if (view.id === id) {
            matches.push(
                kind === 'view' && view.kind === 'browser' && (view.browserOwner === undefined || view.browserOwner === machineId)
                    ? JSON.stringify([folder, view.id, shared])
                    : null
            );
        }
        if (view.kind === 'canvas') {
            for (const node of view.nodes) {
                if (node.id === id) {
                    matches.push(
                        kind === 'node' && node.kind === 'browser' && !view.hidden && (node.browserOwner === undefined || node.browserOwner === machineId)
                            ? JSON.stringify([folder, view.id, shared])
                            : null
                    );
                }
            }
        }
    }
    return matches.length === 1 ? (matches[0] ?? null) : null;
}

export async function wireBrowserControl(
    home: string,
    machineId: string,
    auth: AuthStore,
    store: ProjectStore,
    lifecycle: NodeLifecycle
): Promise<BrowserControl> {
    const storage = new BrowserControlStore(home, machineId);
    const control = new BrowserControl(
        {
            holds: (clientId, projectId) => store.heldBy(clientId, projectId),
            location: (target) => locationOf(store, machineId, target),
            ownsSession: (sessionId) => auth.ownsSession(sessionId),
            owner: async () => {
                const binding = await auth.accountBinding();
                return binding ? JSON.stringify([binding.id, binding.since]) : binding === null ? 'local-after-sign-out' : 'local';
            }
        },
        storage,
        await storage.load()
    );
    lifecycle.on('placed', (projectId) => control.reconcile(projectId));
    store.onHoldReleased((clientId, projectId) => control.releaseProject(clientId, projectId));
    auth.onAccountChanged(() =>
        control.ownerChanged(true).catch((error: unknown) => {
            console.error('Clearing browser control permissions after an account change failed:', errorText(error));
        })
    );
    await control.ownerChanged();
    return control;
}

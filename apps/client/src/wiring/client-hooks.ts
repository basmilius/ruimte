import { lazyNamed } from '@adecore/ui';
import type { ActionRegistry } from '@ruimte/actions';
import { provideClientActionLoader } from '@/action-port/client-action-loader';
import { diagramExportKind } from '@/diagram/export-kind';
import { drawingExportKind } from '@/drawing/export-kind';
import { launchApprovalAnswers } from '@/launches/approval-answer';
import { watchNewClients } from '@/machine-ui/new-clients';
import { provideExtensionChat } from '@/nodes/extension-chat';
import { PlanSync } from '@/plan/plans';
import { provideLaunchApprovalAnswers } from '@/prompts/launch-answers';
import { exportKindRegistry } from '@/registry/export-kinds';
import { provideFileDocument, provideRender } from '@/render-port/render-port';
import { canvasExportKind, chatExportKind, fileExportKind, noteExportKind } from '@/render/export-kinds';
import { useDocument } from '@/state/document';
import { watchDrafts } from '@/state/draft-sync';
import { watchNodeActivity } from '@/state/node-activity';
import { watchPushAttention } from '@/state/push-attention';
import { watchSnoozes } from '@/state/snooze';
import { textDrafts } from '@/state/text-drafts';
import { holdUnkeptText } from '@/state/unsaved-close';
import { machineAnswers } from '@/transport/features';
import { pool } from '@/transport/index';
import { reportPresence } from '@/transport/presence';
import { installCommands } from '@/wiring/commands';
import { installWindowDialogs } from '@/wiring/dialogs';
import { installSettingsSections } from '@/wiring/settings';
import { watchEveryMachine } from '@/workspace/connections';
import { liveDraftLink } from '@/workspace/draft-link';

let installed = false;
let building: Promise<ActionRegistry<void>> | null = null;

/* One registry, built once; a failed load is tried again by the next action. */
function loadActions(): Promise<ActionRegistry<void>> {
    building ??= import('@/actions/client-actions')
        .then(({ createClientActionRegistry }) => createClientActionRegistry(useDocument))
        .catch((error: unknown) => {
            building = null;

            throw error;
        });

    return building;
}

/*
 * Installs the late hooks, so no lower layer imports the feature that fills it: the loader of the action registry, the
 * chat body of an extension, the render stage and what it renders of each kind, the document view of an extension's
 * `<FileDocument>`, the live link of a text draft, the answers to a launch's approval card, which Home draws without a
 * workspace, and what every machine's link is watched for. Once per process, whoever
 * calls it first: `main.tsx`, the DOM harness and the unit preload all take this same wiring.
 */
export function installClientHooks(): void {
    if (installed) {
        return;
    }

    installed = true;
    provideClientActionLoader(loadActions);
    provideExtensionChat();
    // The snapshot, its print stylesheet and each kind's painter load with the first export rather than with the start
    // screen; the stage they draw on hangs in the workspace.
    provideRender(async (request) => (await import('@/render/export')).exportDocument(request));
    provideFileDocument(lazyNamed(() => import('@/render/document'), 'FileDocumentView'));
    exportKindRegistry.add(fileExportKind, noteExportKind, drawingExportKind, diagramExportKind, chatExportKind, canvasExportKind);
    installCommands();
    installSettingsSections();
    installWindowDialogs();
    textDrafts.provideLinks(liveDraftLink);
    provideLaunchApprovalAnswers(launchApprovalAnswers);

    if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => textDrafts.keepUnsaved());
        window.addEventListener('beforeunload', (event) => holdUnkeptText(event));
    }

    watchEveryMachine((endpointId, transport) => watchPushAttention(endpointId, transport));
    watchEveryMachine((endpointId, transport) => reportPresence(transport, () => machineAnswers(pool.statusOf(endpointId), 'presence.report')));
    watchEveryMachine((endpointId, transport) => watchSnoozes(endpointId, transport));
    watchEveryMachine((endpointId, transport) => watchDrafts(endpointId, transport, () => machineAnswers(pool.statusOf(endpointId), 'draft.set')));
    watchEveryMachine((endpointId, transport) => watchNewClients(endpointId, transport));
    watchEveryMachine((endpointId, transport) => watchNodeActivity(endpointId, transport, () => machineAnswers(pool.statusOf(endpointId), 'activity.list')));
    watchEveryMachine((endpointId, transport) => {
        const plans = new PlanSync(endpointId, transport);

        return () => plans.dispose();
    });
}

import { ToolRefusal } from '@adecore/agents/context';
import type { BrowserControlTarget, BrowserDriveAction } from '@ruimte/contracts';
import type { BrowserControlRecipient } from '../browser/control.ts';
import type { DriveOutcome } from '../browser/drive.ts';
import type { IndexedPlace } from '../projects/project-index.ts';
import { checkUrl } from '../projects/urls.ts';

export interface AgentBrowserAccess {
    drive(caller: string, projectId: string | undefined, id: string, action: BrowserDriveAction): Promise<DriveOutcome>;
    shot(caller: string, projectId: string, id: string): Promise<{ outcome: DriveOutcome; path: string }>;
}

interface BrowserAccessHost {
    sessionPlace(id: string): IndexedPlace | null;
    locate(id: string): IndexedPlace | null;
    recipient(target: BrowserControlTarget): Promise<BrowserControlRecipient | null>;
    drive(target: BrowserControlTarget, action: BrowserDriveAction, recipient: BrowserControlRecipient): Promise<DriveOutcome | null>;
    writeShot(id: string, image: Uint8Array): Promise<string>;
    discardShot(path: string): Promise<void>;
}

export function browserAccessRefusal(): ToolRefusal {
    return new ToolRefusal('browser-control-required', 'Browser control requires an active page approved by the person in this session’s project');
}

export function agentBrowserAccess(host: BrowserAccessHost): AgentBrowserAccess {
    async function run<T>(
        caller: string,
        requestedProject: string | undefined,
        id: string,
        action: BrowserDriveAction,
        deliver: (outcome: DriveOutcome) => Promise<T>,
        discard?: (result: T) => Promise<void>
    ): Promise<T> {
        const projectId = host.sessionPlace(caller)?.projectId;
        if (projectId === undefined || (requestedProject !== undefined && requestedProject !== projectId)) {
            throw browserAccessRefusal();
        }
        const place = host.locate(id);
        if (place?.projectId !== projectId) {
            throw browserAccessRefusal();
        }
        const target: BrowserControlTarget = { projectId, id, kind: place.canvasId === null ? 'view' : 'node' };
        const recipient = await host.recipient(target);
        if (recipient === null || host.sessionPlace(caller)?.projectId !== projectId) {
            throw browserAccessRefusal();
        }
        const outcome = await host.drive(target, action.kind === 'go' ? { ...action, url: checkUrl(action.url) } : action, recipient);
        if (outcome === null || (await host.recipient(target)) !== recipient || host.sessionPlace(caller)?.projectId !== projectId) {
            throw browserAccessRefusal();
        }
        const result = await deliver(outcome);
        if (discard !== undefined && ((await host.recipient(target)) !== recipient || host.sessionPlace(caller)?.projectId !== projectId)) {
            await discard(result);
            throw browserAccessRefusal();
        }
        return result;
    }

    return {
        drive: (caller, projectId, id, action) => run(caller, projectId, id, action, async (outcome) => outcome),
        shot: (caller, projectId, id) =>
            run(
                caller,
                projectId,
                id,
                { kind: 'shot' },
                async (outcome) => {
                    if (outcome.image === undefined) {
                        throw new ToolRefusal('shot-failed', 'The approved page could not be photographed');
                    }
                    return { outcome, path: await host.writeShot(id, outcome.image) };
                },
                ({ path }) => host.discardShot(path)
            )
    };
}

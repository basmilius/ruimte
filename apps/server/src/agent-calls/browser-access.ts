import { ToolRefusal } from '@adecore/agents/context';
import type { BrowserControlChanged, BrowserControlTarget, BrowserDriveAction } from '@ruimte/contracts';
import type { BrowserControlRecipient } from '../browser/control.ts';
import type { DriveOutcome } from '../browser/drive.ts';
import type { IndexedPlace } from '../projects/project-index.ts';
import { checkUrl } from '../projects/urls.ts';

type LocalSession = { caller: string; current(): boolean };

export interface AgentBrowserAccess {
    list?(session: LocalSession): Promise<BrowserControlChanged[]>;
    connect?(session: LocalSession, id: string): Promise<string>;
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
    targets?(projectId: string): Promise<BrowserControlChanged[]>;
    isCurrent?(recipient: BrowserControlRecipient): boolean;
    title?(id: string): string | null;
    connect?(target: BrowserControlTarget, generation: string, name: string, current: () => boolean): Promise<string>;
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

    function sessionProject(session: LocalSession): string {
        const project = session.current() ? host.sessionPlace(session.caller)?.projectId : undefined;
        if (project === undefined) {
            throw browserAccessRefusal();
        }
        return project;
    }

    return {
        async list(session) {
            const project = sessionProject(session);
            const targets = (await host.targets?.(project)) ?? [];
            if (sessionProject(session) !== project) {
                throw browserAccessRefusal();
            }
            return targets.filter(({ target }) => host.locate(target.id)?.projectId === project);
        },
        async connect(session, id) {
            const projectId = sessionProject(session);
            const place = host.locate(id);
            if (place?.projectId !== projectId || !host.connect || !host.isCurrent) {
                throw browserAccessRefusal();
            }
            const target: BrowserControlTarget = { projectId, id, kind: place.canvasId === null ? 'view' : 'node' };
            const recipient = await host.recipient(target);
            if (recipient === null || sessionProject(session) !== projectId) {
                throw browserAccessRefusal();
            }
            const current = () => session.current() && host.sessionPlace(session.caller)?.projectId === projectId && host.isCurrent?.(recipient) === true;
            return host.connect(target, recipient.binding.generation, host.title?.(session.caller) ?? 'Agent', current);
        },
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

import { ToolRefusal } from '@adecore/agents/context';
import type { BrowserControlChanged, BrowserControlTarget, BrowserDriveAction } from '@ruimte/contracts';
import type { BrowserControlRecipient } from '../browser/control.ts';
import type { DriveOutcome } from '../browser/drive.ts';
import type { IndexedPlace } from '../projects/project-index.ts';
import { checkUrl } from '../projects/urls.ts';
import { browserShot, type BrowserShot, type LocalBrowserCaller } from '../shots.ts';

export interface AgentBrowserAccess {
    list?(session: LocalBrowserCaller): Promise<BrowserControlChanged[]>;
    connect?(session: LocalBrowserCaller, id: string): Promise<string>;
    drive(caller: string, projectId: string | undefined, id: string, action: BrowserDriveAction): Promise<DriveOutcome>;
    shot(session: LocalBrowserCaller, id: string): Promise<BrowserShot>;
}

interface BrowserAccessHost {
    sessionPlace(id: string): IndexedPlace | null;
    locate(id: string): IndexedPlace | null;
    recipient(target: BrowserControlTarget): Promise<BrowserControlRecipient | null>;
    drive(target: BrowserControlTarget, action: BrowserDriveAction, recipient: BrowserControlRecipient): Promise<DriveOutcome | null>;
    targets?(projectId: string): Promise<BrowserControlChanged[]>;
    isCurrent(recipient: BrowserControlRecipient): boolean;
    title?(id: string): string | null;
    connect?(target: BrowserControlTarget, generation: string, name: string, current: () => boolean): Promise<string>;
}

export function browserAccessRefusal(): ToolRefusal {
    return new ToolRefusal('browser-control-required', 'Browser control requires an active page approved by the person in this session’s project');
}

export function agentBrowserAccess(host: BrowserAccessHost): AgentBrowserAccess {
    async function run(
        session: LocalBrowserCaller,
        requestedProject: string | undefined,
        id: string,
        action: BrowserDriveAction
    ): Promise<{ outcome: DriveOutcome; current(): boolean }> {
        const projectId = sessionProject(session);
        const place = host.locate(id);
        if ((requestedProject !== undefined && requestedProject !== projectId) || place?.projectId !== projectId) {
            throw browserAccessRefusal();
        }
        const target: BrowserControlTarget = { projectId, id, kind: place.canvasId === null ? 'view' : 'node' };
        const recipient = await host.recipient(target);
        const current = () =>
            recipient !== null && session.current() && host.sessionPlace(session.caller)?.projectId === projectId && host.isCurrent(recipient);
        if (recipient === null || !current()) {
            throw browserAccessRefusal();
        }
        const outcome = await host.drive(target, action.kind === 'go' ? { ...action, url: checkUrl(action.url) } : action, recipient);
        if (outcome === null || (await host.recipient(target)) !== recipient || !current()) {
            throw browserAccessRefusal();
        }
        return { outcome, current };
    }

    function sessionProject(session: LocalBrowserCaller): string {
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
            if (place?.projectId !== projectId || !host.connect) {
                throw browserAccessRefusal();
            }
            const target: BrowserControlTarget = { projectId, id, kind: place.canvasId === null ? 'view' : 'node' };
            const recipient = await host.recipient(target);
            if (recipient === null || sessionProject(session) !== projectId) {
                throw browserAccessRefusal();
            }
            const current = () => session.current() && host.sessionPlace(session.caller)?.projectId === projectId && host.isCurrent(recipient);
            return host.connect(target, recipient.binding.generation, host.title?.(session.caller) ?? 'Agent', current);
        },
        async drive(caller, projectId, id, action) {
            const { outcome, current } = await run({ caller, current: () => true }, projectId, id, action);
            if (!current()) {
                throw browserAccessRefusal();
            }
            return outcome;
        },
        async shot(session, id) {
            const { outcome, current } = await run(session, undefined, id, { kind: 'shot' });
            if (!current()) {
                throw browserAccessRefusal();
            }
            return browserShot(session, current, outcome.error === undefined ? outcome.image : undefined);
        }
    };
}

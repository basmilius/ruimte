import { CodedError } from '@adecore/agents';
import { DesignPageError, injectVisualBootstrap, type DesignPageResult } from '@ruimte/contracts';
import type { Area } from '../area.ts';
import type { Dispatcher } from '../dispatcher.ts';
import { assembleDesignPage, designAgentFolder, designPageById, type DesignProject } from '../fs/design-page.ts';
import type { HeldDesignPages } from '../fs/held-design-pages.ts';

class DesignRequestError extends CodedError<'outside-project' | 'no-designs' | 'closed'> {}

export interface DesignDeps {
    /* The project as this client has it on screen, with its hidden design agents; null for one it does not. */
    projectOf(clientId: string, projectId: string): Promise<DesignProject | null>;
    /* Makes the design of a hidden design agent a design of its project; answers the id of the design on its folder. */
    keep(projectId: string, agentId: string, name: string): Promise<string>;
    pages: HeldDesignPages;
}

export function designArea(deps: DesignDeps): Area {
    return { name: 'design', holders: [deps.pages], handlers: (dispatcher) => registerRequests(dispatcher, deps) };
}

function held(project: DesignProject | null): DesignProject {
    if (project === null) {
        throw new DesignRequestError('outside-project', 'This client does not have that project open');
    }
    return project;
}

function registerRequests(dispatcher: Dispatcher, { projectOf, keep, pages }: DesignDeps): void {
    dispatcher.register('design.agent', async (payload, client) => ({
        folder: designAgentFolder(held(await projectOf(client.id, payload.projectId)), payload.agentId)
    }));

    dispatcher.register('design.keep', async ({ projectId, agentId, name }, client) => {
        const project = held(await projectOf(client.id, projectId));

        if (project.scratch === true) {
            throw new DesignRequestError('no-designs', 'The Chats project keeps no designs');
        }

        return { designId: await keep(projectId, agentId, name) };
    });

    dispatcher.register('design.page', async (payload, client): Promise<DesignPageResult> => {
        const project = held(await projectOf(client.id, payload.projectId));
        const page = designPageById(project, payload.designId, payload.file);
        let html: string;
        try {
            const built = await assembleDesignPage(project.folder, page);
            html = payload.bootstrap === true ? injectVisualBootstrap(built) : built;
        } catch (e) {
            if (e instanceof DesignPageError) {
                return e.failure;
            }
            throw e;
        }
        // A channel that went while the page was built would leave a page nobody reads.
        if (client.closed === true) {
            throw new DesignRequestError('closed', 'The client left before its page was built');
        }
        return { kind: 'page', ...pages.hold(client.id, html) };
    });
}

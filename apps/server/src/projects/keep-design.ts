import { designFolderOf, DESIGN_FOLDERS, designPlaces, isSharedDesign, standaloneOf, type ProjectDesignView } from '@ruimte/contracts';
import { ProjectError } from './project-error.ts';
import type { ProjectStore } from './project-store.ts';

/* The name of a folder under the private designs, so the kept design moves with its side; any other path stays as it is. */
function designPathOf(folder: string): string {
    const side = `${DESIGN_FOLDERS[0]}/`;

    return folder.startsWith(side) ? folder.slice(side.length) : folder;
}

/*
 * Makes the work of a hidden design agent a Design view on the same folder, with the agent's own chat as its first.
 * The view takes the agent's id, so its session, task and lineage (with its depth and mode ceiling) go on as they
 * were; only the hidden record goes, since the project places the chat from here on. A design that already stands on
 * the folder is answered instead. Answers the design's id.
 */
export async function keepAgentDesign(store: Pick<ProjectStore, 'mutate' | 'hiddenAgents'>, projectId: string, agentId: string, name: string): Promise<string> {
    return await store.mutate<string>(projectId, (content, { shared }) => {
        const agent = store.hiddenAgents.get(agentId);
        const folder = agent?.projectId === projectId ? agent.design : undefined;
        const standing = designPlaces(content.views).find(
            (design) => design.id === agentId || designFolderOf(design, isSharedDesign(design, shared)) === folder
        );

        if (standing !== undefined) {
            return { content: null, result: standing.id };
        }

        if (agent === undefined || folder === undefined) {
            throw new ProjectError('no-design-agent', 'That agent has no design in this project any more');
        }

        const view: ProjectDesignView = {
            kind: 'design',
            id: agentId,
            name,
            // A person named it by keeping it, so neither a prompt nor the CLI renames it.
            titleSource: 'user',
            node: { ...standaloneOf(agent.node), providerFixed: true },
            path: designPathOf(folder)
        };

        return {
            content: { ...content, views: [...content.views, view] },
            result: agentId,
            // After the write, so there is no moment in which nothing places the chat and its work ends as an orphan's.
            landed: () => store.hiddenAgents.remove(new Set([agentId]))
        };
    });
}

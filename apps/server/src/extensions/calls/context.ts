import { isCanvasView, sourceOf, type ContextSource, type ProjectContent } from '@ruimte/contracts';
import { contextSelection } from '@ruimte/contracts/extension-context';
import { errorText } from '../../error-text.ts';
import { folderOf, type ExtensionProjectsPort, type ProjectCallHandlers } from './call.ts';

interface ReadSource {
    id: string;
    kind: string;
    title: string;
    text: string;
}

/* The nodes an extension names and those on the view it names, each as an agent reads it along a line. With `kind`, only nodes of that kind. */
export async function readContext(
    { readSource }: Pick<ExtensionProjectsPort, 'readSource'>,
    { views }: Pick<ProjectContent, 'views'>,
    { projectId, folder }: { projectId: string; folder: string },
    of: { nodeIds?: readonly string[] | undefined; viewId?: string | undefined; kind?: string | undefined }
): Promise<ReadSource[]> {
    const selects = contextSelection(of);
    const sources: ContextSource[] = views
        .filter(isCanvasView)
        .flatMap((view) => view.nodes.filter((node) => selects(node.id, view.id)))
        .flatMap((node) => sourceOf(node, undefined, folder) ?? [])
        .filter((source) => of.kind === undefined || source.kind === of.kind);

    return Promise.all(
        sources.map(async (source) => ({
            id: source.id,
            kind: source.kind,
            title: source.title,
            text: await readSource(source, projectId).catch((e: unknown) => `(${errorText(e)})`)
        }))
    );
}

export const contextCalls: ProjectCallHandlers<'context'> = {
    'context.read': async (context, { nodes, view }) => {
        const projects = context.machine.projects();
        const place = { projectId: context.projectId, folder: folderOf(context) };

        return readContext(projects, await projects.content(context.projectId), place, { nodeIds: nodes?.map((node) => node.id), viewId: view?.id });
    }
};

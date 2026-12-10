import { ToolRefusal } from '@adecore/agents/context';
import type { ActionHandlers, ActionName } from '@ruimte/actions';
import { contentRect, edgeKindCounts, edgeRole, isCanvasView, withItemsOnView, type ProjectCanvasView, type ProjectEdge } from '@ruimte/contracts';
import { isChatView } from '../canvas/chat-view.ts';
import { canvasLines, canvasNamed, field } from '../canvas/host.ts';
import { nodeLines } from '../canvas/nodes.ts';
import { agentCallOf, type ServerActionContext } from './context.ts';
import { mayColor } from './node-actions.ts';

/* What a cut line takes from an agent, said per kind as the confirmation a person reads says it. */
const LINE_LOSS: Record<keyof ReturnType<typeof edgeKindCounts>, string> = {
    context: 'the agent no longer reads the other end',
    target: 'the agent no longer operates that page or device',
    origin: 'only the drawing goes, the task runs on',
    other: 'the line goes'
};

function lineKind(edge: ProjectEdge): keyof typeof LINE_LOSS {
    // An edge without a role is the context line every version has drawn.
    return edge.role === undefined ? 'context' : (edgeRole(edge) ?? 'other');
}

function itemIds(view: ProjectCanvasView): Set<string> {
    return new Set([...view.nodes, ...view.texts, ...(view.lines ?? [])].map((item) => item.id));
}

/*
 * An agent moves items to another canvas through the one rule a person's Move to runs (`withItemsOnView`),
 * in one write, so every id and session stays. What a person confirms an agent cannot, so it is refused
 * instead: a line that would go, unless `dropLines` says so up front, and a move between the shared and
 * the private file, which only a person's save decides.
 */
export const moveActions: ActionHandlers<ServerActionContext> = {
    'canvas.moveToView': async ({ viewId, ids, targetViewId, newViewName, at, dropLines }, call) => {
        const { host, place } = call.context;
        const caller = agentCallOf(call);
        if (targetViewId === null || newViewName !== null) {
            throw new ToolRefusal('view-required', 'An agent moves items to a canvas the project has; view_new makes a new one first');
        }
        return host.projects.mutate(place.projectId, (content, { shared }) => {
            const source = canvasNamed(content, viewId);
            const target = canvasNamed(content, targetViewId);
            const present = itemIds(source);
            const missing = [...new Set(ids)].filter((id) => !present.has(id));
            if (missing.length > 0) {
                const elsewhere = missing.flatMap((id) => {
                    const holder = content.views.filter(isCanvasView).find((view) => itemIds(view).has(id));
                    return holder === undefined ? [] : [`on\t${id}\t${holder.id}\tname that canvas with view`];
                });
                throw new ToolRefusal('unknown-node', `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not on ${source.id}`, [
                    ...elsewhere,
                    ...nodeLines(source)
                ]);
            }
            if (target.id === source.id) {
                throw new ToolRefusal(
                    'same-view',
                    `${ids.join(', ')} already ${ids.length === 1 ? 'stands' : 'stand'} on ${source.id}; name another canvas`,
                    canvasLines(content)
                );
            }
            const sharedSource = shared.includes(source.id);
            const sharedTarget = shared.includes(target.id);
            if (sharedSource !== sharedTarget) {
                throw new ToolRefusal(
                    'crosses-sharing',
                    `${source.id} is ${sharedSource ? 'shared' : 'private'} and ${target.id} is ${sharedTarget ? 'shared' : 'private'}; only a person moves items between the shared and the private file`,
                    content.views
                        .filter(isCanvasView)
                        .filter((view) => view.hidden !== true && view.id !== source.id && shared.includes(view.id) === sharedSource)
                        .map((view) => `canvas\t${view.id}\t${field(view.name)}\t${sharedSource ? 'shared' : 'private'}`)
                );
            }

            let move = withItemsOnView(content.views, source.id, ids, { viewId: target.id });
            if (move === null) {
                throw new ToolRefusal('not-movable', `${ids.join(', ')} cannot move from ${source.id} to ${target.id}`, canvasLines(content));
            }
            const chatView = isChatView(content, caller.caller);
            const moved = new Set(move.nodeIds);
            const out = source.nodes.find((node) => moved.has(node.id) && !mayColor(source, node, caller, chatView));
            if (out !== undefined) {
                throw new ToolRefusal('not-linked', `${out.id} is a node you did not make and no line or # joins you to it, so you cannot move it`, [
                    ...nodeLines(source, { takes: (node) => mayColor(source, node, caller, chatView) }),
                    `see\tlink_new to ${out.id}\tdraws the line this needs`
                ]);
            }
            if (move.droppedEdges.length > 0 && dropLines !== true) {
                throw new ToolRefusal(
                    'drops-lines',
                    `Moving ${ids.join(', ')} cuts ${move.droppedEdges.length} ${move.droppedEdges.length === 1 ? 'line' : 'lines'} to what stays on ${source.id}`,
                    [
                        ...move.droppedEdges.map((edge) => `line\t${edge.id}\t${edge.from}\t${edge.to}\t${lineKind(edge)}\t${LINE_LOSS[lineKind(edge)]}`),
                        'drop_lines\ttrue\tmoves them anyway and removes these lines',
                        'nodes\twith the other ends\tmoves the lines along'
                    ]
                );
            }
            if (at != null) {
                // The frame of what moved, as it landed beside the target's content, gives the shift to the point asked for.
                const landed = move.views.find((view) => view.id === target.id) as ProjectCanvasView;
                const going = new Set([...move.nodeIds, ...move.textIds, ...move.lineIds]);
                const frame = contentRect({
                    nodes: landed.nodes.filter((node) => going.has(node.id)),
                    texts: landed.texts.filter((text) => going.has(text.id)),
                    lines: (landed.lines ?? []).filter((line) => going.has(line.id))
                });
                if (frame !== null) {
                    move = withItemsOnView(
                        content.views,
                        source.id,
                        ids,
                        { viewId: target.id },
                        {
                            x: at.x - frame.x + move.offset.x,
                            y: at.y - frame.y + move.offset.y
                        }
                    )!;
                }
            }
            const output = {
                viewId: source.id,
                view: source.name,
                targetViewId: target.id,
                target: target.name,
                created: false,
                movedIds: [...move.nodeIds, ...move.textIds, ...move.lineIds],
                droppedEdges: edgeKindCounts(move.droppedEdges)
            };
            if (call.dryRun === true) {
                return { content: null, result: { output } };
            }
            return { content: { ...content, views: move.views }, result: { output } };
        });
    }
};

export const movePreviews: readonly ActionName[] = ['canvas.moveToView'];

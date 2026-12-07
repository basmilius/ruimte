import { useChatRow } from '@adecore/agents-react/state';
import { ErrorBoundary, LazyBoundary, lazyNamed } from '@adecore/ui';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useRemoteNodeState } from '@/canvas/remote-node-state';
import { useUntakenTask } from '@/canvas/remote-wait';
import { forgetBackgroundBeside, useBackgroundBeside } from '@/chat/background/background-beside-state';
import { workflowCandidates } from '@/chat/workflow/beside-workflows';
import { besideKey, forgetWorkflowBeside } from '@/chat/workflow/workflow-beside-state';
import { useCanvas, type CanvasNode } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';
import { useEndpoints } from '@/state/endpoints';
import { useWorkspace } from '@/workspace/connections';
import { NodeMachineScope } from '@/workspace/node-machine';

const RoutineBeside = lazyNamed(() => import('@/routines/RoutineBeside'), 'RoutineBeside');
const DesignBeside = lazyNamed(() => import('@/design/DesignNode'), 'DesignBeside');
const WorkflowBeside = lazyNamed(() => import('@/chat/workflow/WorkflowBeside'), 'WorkflowBeside');
const BackgroundBeside = lazyNamed(() => import('@/chat/background/BackgroundBeside'), 'BackgroundBeside');

/*
 * What the canvas draws beside a node from that node's data, never stored and never a node in the
 * store: a routine's runs and its Output, the pages of a design and the workflow a chat runs. They
 * follow the node, so selection, lines a person draws and layouts never see them (`DerivedSet`,
 * `derivedOwnerOf`); the minimap, the resize handles and the keys know them only through `derivedCards`.
 */
export function DerivedCards({ stacking }: { stacking: Readonly<Record<string, number>> }) {
    const { t } = useTranslation('canvas');
    const nodes = useCanvas((s) => s.nodes);
    const hidden = useCanvas((s) => s.hidden);
    const viewId = useCanvas((s) => s.viewId);
    const owners = Object.values(nodes).filter((node) => (node.kind === 'routine' || node.kind === 'design' || node.kind === 'chat') && !hidden.has(node.id));
    // What a window chose beside a chat node goes with the node; a hidden one keeps it for when its group opens.
    useEffect(() => {
        const gone = (key: string): boolean => {
            const [, view, node] = key.split('\n');
            return view === viewId && nodes[node ?? ''] === undefined;
        };
        forgetWorkflowBeside(gone);
        forgetBackgroundBeside(gone);
    }, [nodes, viewId]);
    return owners.map((node) => (
        <ErrorBoundary key={node.id} label={t('node.failed')} compact>
            <LazyBoundary>
                {node.kind === 'routine' ? (
                    <RoutineBeside id={node.id} z={stacking[node.id] ?? 1} />
                ) : node.kind === 'design' ? (
                    <DesignBeside id={node.id} z={stacking[node.id] ?? 1} />
                ) : (
                    <NodeMachineScope machine={node.machine}>
                        <ChatBeside node={node} z={stacking[node.id] ?? 1} />
                    </NodeMachineScope>
                )}
            </LazyBoundary>
        </ErrorBoundary>
    ));
}

/*
 * A chat node's workflow, read from the machine the node runs on. `NodeMachineScope` falls back to the
 * workspace's own machine for one this client does not know, so such a node, one whose machine refuses
 * it and one whose chat was not started there draw nothing rather than another machine's chat. A known
 * machine that is only away keeps the cards, which then say they are not up to date.
 */
function ChatBeside({ node, z }: { node: CanvasNode; z: number }) {
    const machine = node.machine;
    const workspaceId = useWorkspace()?.connection.endpointId;
    const remote = useRemoteNodeState(machine, workspaceId);
    const known = useEndpoints((s) => machine === undefined || s.endpoints.some((row) => row.id === machine || row.daemonId === machine));
    const unstarted = useUntakenTask(node.id, machine);
    const viewId = useCanvas((s) => s.viewId);
    // Asked here, before the cards' chunks, so a canvas whose chats run no workflow and show no command never loads them.
    const runsWorkflow = useChatRow(node.id, (row) => row !== undefined && workflowCandidates(row).length > 0);
    const showsCommands = useBackgroundBeside(besideKey(useEndpointId(), viewId ?? '', node.id)).length > 0;
    if (!runsWorkflow && !showsCommands) {
        return null;
    }
    if (machine !== undefined && (!known || remote === 'unlinked' || remote === 'too-old' || unstarted !== null)) {
        return null;
    }
    return (
        <>
            {runsWorkflow && <WorkflowBeside id={node.id} z={z} />}
            {showsCommands && <BackgroundBeside id={node.id} z={z} />}
        </>
    );
}

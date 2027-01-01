import { ChatPromptFeed } from '@adecore/agents-react/chat';
import type { PromptSubject } from '@adecore/agents-react/prompts';
import { useChats } from '@adecore/agents-react/state';
import { nodeChats } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { canvasPrompts, samePrompts, type CanvasPrompt } from '@/attention/canvas-prompts';
import { computerApprovalsOf, useComputer } from '@/computer/computer';
import { proposalsOf, useProposals } from '@/proposals/proposals';
import { secretRequestsOf, useSecrets } from '@/secrets/secrets';
import { browserRunApprovalsOf, useBrowserRunApprovals } from '@/state/browser-runs';
import { useCanvasStore, type CanvasNode } from '@/state/canvas';
import { subscribeChatThreads } from '@/state/chats';
import { useEndpointId } from '@/state/current-endpoint';
import { delegatesOf } from '@/state/delegation';
import { useDocument } from '@/state/document';
import { placedIds } from '@/state/hidden-agents';
import { endpointKey, endpointOfNode } from '@/state/keys';
import { launchApprovalsOf, useLaunchApprovals } from '@/state/launch-approvals';
import { mergeProposalsOf, useMergeProposals } from '@/state/merge-proposals';
import { useProject } from '@/state/project';
import { useSessions } from '@/state/sessions';
import { useSnoozes } from '@/state/snooze';
import { useTasks } from '@/state/tasks';
import { tunnelProposalsOf, useTunnelProposals } from '@/state/tunnel-proposals';
import { useWaitingSince } from '@/state/waiting';
import { chatScopeOf } from '@/workspace/chat-scope';

interface StackPrompts {
    prompts: CanvasPrompt[];
    /* The prompts of snoozed nodes, kept out of the stack until the snooze ends or a person ends it. */
    snoozed: CanvasPrompt[];
}

const NONE: StackPrompts = { prompts: [], snoozed: [] };

function isPromptNode(node: CanvasNode): boolean {
    return node.kind === 'chat' || node.kind === 'terminal' || node.kind === 'design';
}

function samePromptNode(before: CanvasNode, next: CanvasNode): boolean {
    return (
        before === next ||
        (before.kind === next.kind &&
            before.title === next.title &&
            before.provider === next.provider &&
            before.machine === next.machine &&
            before.chats === next.chats)
    );
}

/* Whether any node a prompt can belong to appeared, left, or changed a field that feeds the stack or its feeds. */
function promptNodesChanged(before: Readonly<Record<string, CanvasNode>>, next: Readonly<Record<string, CanvasNode>>): boolean {
    if (before === next) {
        return false;
    }

    for (const [id, after] of Object.entries(next)) {
        const prev = before[id];

        if (after === prev) {
            continue;
        }

        if (isPromptNode(after)) {
            if (prev === undefined || !samePromptNode(prev, after)) {
                return true;
            }
        } else if (prev !== undefined && isPromptNode(prev)) {
            return true;
        }
    }

    for (const [id, prev] of Object.entries(before)) {
        if (!Object.hasOwn(next, id) && isPromptNode(prev)) {
            return true;
        }
    }

    return false;
}

/*
 * The prompts of the canvas in this cell. It subscribes rather than selecting: every streamed word
 * changes the chats store, and the stack should only hear about a prompt that came or went.
 */
export function useCanvasPrompts(): StackPrompts {
    const canvasStore = useCanvasStore();
    const endpointId = useEndpointId();
    // The project's own cards show on each of its canvases; a canvas outside a project has none.
    const projectId = useProject((s) => s.current?.projectId ?? null);
    const [prompts, setPrompts] = useState<StackPrompts>(NONE);

    useEffect(() => {
        const feeds = new Map<string, ChatPromptFeed>();
        const descendants = new Map<string, readonly PromptSubject[]>();
        let reconciling = false;
        const update = (): void => {
            // Every feed answers as it starts, and the reconcile that starts them ends with one update for all.
            if (reconciling) {
                return;
            }

            const nodes = Object.values(canvasStore.getState().nodes);
            const tasks = useTasks.getState().byEndpoint;
            const placed = new Set(placedIds(useDocument.getState().views));
            const delegates = new Map(
                nodes.flatMap((node) => {
                    const machine = endpointOfNode(node, endpointId);

                    return nodeChats(node).map((chat) => [endpointKey(machine, chat.id), delegatesOf(chat.id, tasks, machine, placed)] as const);
                })
            );

            // The cards of every machine a node on this canvas or an agent below it runs on: a card belongs to who asks, wherever that runs.
            const machines = [
                ...new Set([
                    endpointId,
                    ...nodes.map((node) => endpointOfNode(node, endpointId)),
                    ...[...delegates.values()].flat().map((delegate) => delegate.endpointId)
                ])
            ];

            const next = canvasPrompts({
                nodes,
                endpointId,
                sessions: useSessions.getState().byKey,
                chats: useChats.getState().byKey,
                descendants,
                computer: machines.flatMap(computerApprovalsOf),
                browserRuns: machines.flatMap(browserRunApprovalsOf),
                secrets: machines.flatMap(secretRequestsOf),
                proposals: machines.flatMap(proposalsOf),
                tunnelProposals: machines.flatMap(tunnelProposalsOf),
                mergeProposals: machines.flatMap(mergeProposalsOf),
                launchApprovals: machines.flatMap(launchApprovalsOf),
                ...(projectId === null ? {} : { project: { projectId, approvals: launchApprovalsOf(endpointId) } }),
                delegates,
                waitingSince: useWaitingSince.getState().byKey,
                snoozes: useSnoozes.getState().byKey
            });
            setPrompts((current) =>
                samePrompts(current.prompts, next.prompts) && samePrompts(current.snoozed, next.snoozed)
                    ? current
                    : { prompts: next.prompts, snoozed: next.snoozed }
            );
        };
        const reconcile = (): void => {
            reconciling = true;
            const active = new Set<string>();
            for (const node of Object.values(canvasStore.getState().nodes)) {
                const machine = endpointOfNode(node, endpointId);
                // Every chat a node holds, a design node's later ones included.
                for (const chat of nodeChats(node)) {
                    const key = endpointKey(machine, chat.id);
                    active.add(key);
                    if (!feeds.has(key)) {
                        const feed = new ChatPromptFeed(chatScopeOf(machine), chat.id, (subjects) => {
                            descendants.set(key, subjects);
                            update();
                        });
                        feeds.set(key, feed);
                        feed.start();
                    }
                }
            }
            for (const [key, feed] of feeds) {
                if (!active.has(key)) {
                    feed.dispose();
                    feeds.delete(key);
                    descendants.delete(key);
                }
            }
            reconciling = false;
            update();
        };
        reconcile();
        const unsubscribe = [
            // Moving the camera, changing selection, or dragging a node changes no prompt.
            canvasStore.subscribe((state, previous) => {
                if (!promptNodesChanged(previous.nodes, state.nodes)) {
                    return;
                }

                reconcile();
            }),
            subscribeChatThreads(update),
            useSessions.subscribe(update),
            useComputer.subscribe(update),
            useBrowserRunApprovals.subscribe(update),
            useSecrets.subscribe(update),
            useProposals.subscribe(update),
            useTunnelProposals.subscribe(update),
            useMergeProposals.subscribe(update),
            useLaunchApprovals.subscribe(update),
            useSnoozes.subscribe(update),
            useTasks.subscribe(update)
        ];
        return () => {
            for (const feed of feeds.values()) {
                feed.dispose();
            }
            for (const off of unsubscribe) {
                off();
            }
        };
    }, [canvasStore, endpointId, projectId]);

    return prompts;
}

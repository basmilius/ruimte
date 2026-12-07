import { ChatPromptFeed } from '@adecore/agents-react/chat';
import type { PromptSubject } from '@adecore/agents-react/prompts';
import { useChats } from '@adecore/agents-react/state';
import { nodeChats } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { canvasPrompts, samePrompts, type CanvasPrompt } from '@/attention/canvas-prompts';
import { onlyCameraMoved } from '@/canvas-model/camera-slice';
import { computerApprovalsOf, useComputer } from '@/computer/computer';
import { proposalsOf, useProposals } from '@/proposals/proposals';
import { secretRequestsOf, useSecrets } from '@/secrets/secrets';
import { useCanvasStore } from '@/state/canvas';
import { subscribeChatThreads } from '@/state/chats';
import { useEndpointId } from '@/state/current-endpoint';
import { endpointKey, endpointOfNode } from '@/state/keys';
import { mergeProposalsOf, useMergeProposals } from '@/state/merge-proposals';
import { useSessions } from '@/state/sessions';
import { useSnoozes } from '@/state/snooze';
import { tunnelProposalsOf, useTunnelProposals } from '@/state/tunnel-proposals';
import { useWaitingSince } from '@/state/waiting';
import { chatScopeOf } from '@/workspace/chat-scope';

interface StackPrompts {
    prompts: CanvasPrompt[];
    /* The prompts of snoozed nodes, kept out of the stack until the snooze ends or a person ends it. */
    snoozed: CanvasPrompt[];
}

const NONE: StackPrompts = { prompts: [], snoozed: [] };

/*
 * The prompts of the canvas in this cell. It subscribes rather than selecting: every streamed word
 * changes the chats store, and the stack should only hear about a prompt that came or went.
 */
export function useCanvasPrompts(): StackPrompts {
    const canvasStore = useCanvasStore();
    const endpointId = useEndpointId();
    const [prompts, setPrompts] = useState<StackPrompts>(NONE);

    useEffect(() => {
        const feeds = new Map<string, ChatPromptFeed>();
        const descendants = new Map<string, readonly PromptSubject[]>();
        const update = (): void => {
            const nodes = Object.values(canvasStore.getState().nodes);
            // The cards of every machine a node on this canvas runs on: a card belongs to the node that asks, wherever that runs.
            const machines = [...new Set([endpointId, ...nodes.map((node) => endpointOfNode(node, endpointId))])];
            const next = canvasPrompts({
                nodes,
                endpointId,
                sessions: useSessions.getState().byKey,
                chats: useChats.getState().byKey,
                descendants,
                computer: machines.flatMap(computerApprovalsOf),
                secrets: machines.flatMap(secretRequestsOf),
                proposals: machines.flatMap(proposalsOf),
                tunnelProposals: machines.flatMap(tunnelProposalsOf),
                mergeProposals: machines.flatMap(mergeProposalsOf),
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
            update();
        };
        reconcile();
        const unsubscribe = [
            // A camera that moved changes no prompt, and a canvas moves it every frame of a pan or a zoom.
            canvasStore.subscribe((state, previous) => {
                if (onlyCameraMoved(state, previous)) {
                    return;
                }

                reconcile();
            }),
            subscribeChatThreads(update),
            useSessions.subscribe(update),
            useComputer.subscribe(update),
            useSecrets.subscribe(update),
            useProposals.subscribe(update),
            useTunnelProposals.subscribe(update),
            useMergeProposals.subscribe(update),
            useSnoozes.subscribe(update)
        ];
        return () => {
            for (const feed of feeds.values()) {
                feed.dispose();
            }
            for (const off of unsubscribe) {
                off();
            }
        };
    }, [canvasStore, endpointId]);

    return prompts;
}

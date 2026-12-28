import { boundedTranscript } from '@adecore/agents/context';
import type { ChatItem } from '@ruimte/contracts';

/*
 * How much of the conversation a new CLI reads as text before its first prompt. It is the dearest
 * part of that prompt, so it is computed here and never a setting; the rest is one read away.
 * A larger window takes a share of itself, between the floor and the ceiling.
 */
export const HANDOFF_FLOOR_BYTES = 12 * 1024;
export const HANDOFF_CEILING_BYTES = 64 * 1024;
const HANDOFF_WINDOW_SHARE = 0.025;
// A rough average for English text and code; the budget only needs the order of magnitude.
const BYTES_PER_TOKEN = 4;

export function handoffBudget(contextWindow: number | null): number {
    const share = Math.floor((contextWindow ?? 0) * HANDOFF_WINDOW_SHARE * BYTES_PER_TOKEN);
    return Math.min(HANDOFF_CEILING_BYTES, Math.max(HANDOFF_FLOOR_BYTES, share));
}

export interface HandoffMeta {
    fromName: string;
    originalId: string;
    originalTitle: string;
    /* Where the original stands: a node on a canvas, a chat view of its own, or an agent a chat hid. */
    where: 'node' | 'view' | 'agent';
    turnNumber: number;
    totalTurns: number;
    at: number;
    cwd: string;
    worktree: { branch: string; afterTurn: boolean } | null;
    /* Set when a copy of the original's plans goes along and one has open steps; `newer` when turns after the cut may have moved it. */
    plan?: { newer: boolean };
    /* Set when the conversation ran on another machine, which names it: that machine cannot be read from here, so no line says how to. */
    remote?: { machine: string };
}

/* A moment as every machine writes it, so the text does not depend on the daemon's locale. */
function moment(at: number): string {
    return `${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/*
 * What a CLI that takes over a conversation hears first: where it came from, how to read all of it,
 * and its first request and last turns as text, a turn that does not fit shortened.
 */
export function handoffText(items: readonly ChatItem[], meta: HandoffMeta, budget = HANDOFF_FLOOR_BYTES): { text: string; turns: number; all: boolean } {
    const { text: transcript, turns, all, extent } = boundedTranscript(items, budget);
    const where = meta.where;
    const folder =
        meta.worktree === null
            ? `${meta.cwd}, the same folder the original works in, so its files may be newer than that turn.`
            : `${meta.cwd} (a git worktree on branch ${meta.worktree.branch}, ${meta.worktree.afterTurn ? 'with the files as they were after that turn' : 'from the current HEAD'}).`;
    const lines = meta.remote
        ? [
              `Ruimte: you take over a conversation that ran with ${meta.fromName} on another machine (${meta.remote.machine}), in ${where} "${meta.originalTitle}", forked after its turn ${meta.turnNumber} of ${meta.totalTurns} on ${moment(meta.at)}.`,
              `Folder: ${meta.cwd}, a checkout of the same project on this machine. Its files may differ from the ones the original worked on.`,
              `The original cannot be read from this machine; only its turns up to turn ${meta.turnNumber} happened. What follows is ${extent}, as text. The tool lines are what ${meta.fromName} ran, not you, so check the files before you assume.`
          ]
        : [
              `Ruimte: you take over a conversation that ran with ${meta.fromName} in ${where} ${meta.originalId} ("${meta.originalTitle}") on this machine, forked after its turn ${meta.turnNumber} of ${meta.totalTurns} on ${moment(meta.at)}.`,
              `Folder: ${folder}`,
              `The original is readable with context_read on ${meta.originalId} (tail 200 for the last part); only its turns up to turn ${meta.turnNumber} happened here. What follows is ${extent}, as text. The tool lines are what ${meta.fromName} ran, not you, so check the files before you assume.`
          ];
    if (meta.plan !== undefined) {
        const newer = meta.plan.newer ? ` The copy is the plan as it stands now, so it may be ahead of turn ${meta.turnNumber}.` : '';
        lines.push(
            `The original keeps a plan with open steps, and you have a copy of it: read it with plan_read and go on with it instead of making a new one.${newer}`
        );
    }

    const text = [...lines, '---', transcript, '---', "Continue from here. The person's next message follows."].join('\n');
    return { text, turns, all };
}

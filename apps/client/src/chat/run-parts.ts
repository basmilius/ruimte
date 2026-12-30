import type { ToolRunStep } from '@adecore/agents-react';
import { takesBrowserRun } from '@/browser-runs/tools';
import { takesComputerTool } from '@/computer/tools';

type RunFamily = 'computer' | 'browser';

/* The part of a run one card draws. */
interface RunPart {
    family: RunFamily;
    steps: ToolRunStep[];
}

export function takesRunTool(tool: string): boolean {
    return takesComputerTool(tool) || takesBrowserRun(tool);
}

/* A run holds the calls of every tool with a card, so it is split where the agent went from one kind to the other. What stands between two calls stays with the one before it. */
export function runParts(steps: readonly ToolRunStep[]): RunPart[] {
    const parts: RunPart[] = [];

    for (const step of steps) {
        const before = parts.at(-1);
        const family: RunFamily = step.kind !== 'call' ? (before?.family ?? 'computer') : takesBrowserRun(step.tool) ? 'browser' : 'computer';

        if (before?.family === family) {
            before.steps.push(step);
        } else {
            parts.push({ family, steps: [step] });
        }
    }

    return parts;
}

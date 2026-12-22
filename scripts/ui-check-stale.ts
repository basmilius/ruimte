import { dirname } from 'node:path';

/* Longer than any check takes, so another agent's project is never taken from under it. */
export const STALE_AFTER_MS = 4 * 60 * 60 * 1000;

export interface CheckProject {
    readonly projectId: string;
    readonly folder: string;
    readonly lastOpenedAt: number;
}

export interface CheckFolder {
    readonly folder: string;
    readonly modifiedAt: number;
}

export interface StaleCheck {
    readonly folder: string;
    readonly projectId: string | null;
}

/* The earlier checks to clean up: only what sits directly in `root`, with its project or without, and unused for a while. */
export function staleChecks(root: string, projects: readonly CheckProject[], folders: readonly CheckFolder[], now: number): StaleCheck[] {
    const checks = new Map<string, { projectId: string | null; usedAt: number }>();

    for (const { folder, modifiedAt } of folders) {
        checks.set(folder, { projectId: null, usedAt: modifiedAt });
    }

    for (const { projectId, folder, lastOpenedAt } of projects) {
        checks.set(folder, { projectId, usedAt: Math.max(lastOpenedAt, checks.get(folder)?.usedAt ?? 0) });
    }

    return [...checks]
        .filter(([folder, { usedAt }]) => dirname(folder) === root && now - usedAt > STALE_AFTER_MS)
        .map(([folder, { projectId }]) => ({ folder, projectId }));
}

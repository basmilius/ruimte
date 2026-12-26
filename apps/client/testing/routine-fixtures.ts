import { zonedTime, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';

export const AMS = 'Europe/Amsterdam';

// Sunday 25 October 2026, 14:20 on the machine's clock: the night the clocks went back.
export const NOW = zonedTime(2026, 10, 25, 14, 20, AMS);

/* A run of the `morning` routine, due at nine on a day of October 2026. */
export function routineRun(runId: string, day: number, patch: Partial<RoutineRun> & Pick<RoutineRun, 'state'>): RoutineRun {
    const due = zonedTime(2026, 10, day, 9, 0, AMS);
    return { runId, routineId: 'morning', projectId: 'project-atlas', kind: 'scheduled', due, at: due, endedAt: due + 180_000, ...patch };
}

/* An approved agent routine of the project Atlas, on weekdays at nine. */
export function routineEntry(id: string, title: string, patch: Partial<RoutineEntry> = {}): RoutineEntry {
    return {
        routine: {
            id,
            kind: 'agent',
            title,
            schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '09:00' },
            outputKey: id,
            prompt: 'Summarize what changed on main.',
            provider: 'claude',
            mode: 'supervised',
            perRun: 'new'
        },
        projectId: 'project-atlas',
        projectName: 'Atlas',
        shared: false,
        local: {},
        digest: `digest-${id}`,
        approved: true,
        next: zonedTime(2026, 10, 26, 9, 0, AMS),
        runs: [],
        ...patch
    };
}

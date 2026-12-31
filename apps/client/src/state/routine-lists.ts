import type { RoutineListResult } from '@ruimte/contracts';
import { create } from 'zustand';

export type RoutineListRow = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; result: RoutineListResult };

/* The routines of each machine, over all its projects, which `routines/routine-list.ts` reads. */
export const useRoutineLists = create<{ lists: Readonly<Record<string, RoutineListRow>> }>(() => ({ lists: {} }));

import { lazyNamed } from '@adecore/ui';
import { OUTPUT_PANEL } from '@/output/panel';
import type { PanelDefinition } from '@/registry/panels';
import { ROUTINES_PANEL } from '@/routines/panel';
import type { HomePanelKind } from '@/state/home-panel';

/* The panels of a project that Home has too, each over every connected machine there. */
export const HOME_PANELS: Readonly<Record<HomePanelKind, PanelDefinition>> = {
    output: { ...OUTPUT_PANEL, component: lazyNamed(() => import('@/home/HomeOutputList'), 'HomeOutputList') },
    routines: { ...ROUTINES_PANEL, component: lazyNamed(() => import('@/home/HomeRoutinesPanel'), 'HomeRoutinesPanel') }
};

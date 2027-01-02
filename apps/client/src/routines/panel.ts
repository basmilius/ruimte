import { lazyNamed } from '@adecore/ui';
import { Clock } from 'lucide-react';
import type { PanelDefinition } from '@/registry/panels';
import { ROUTINES_PANEL_KIND } from '@/state/routines-panel';

/* One width everywhere, since the strip of days, the rows and the card beside them are measured for it. */
export const ROUTINES_PANEL_WIDTH = 372;

/* The clock in the rail opens it, which also shows a dot and is absent on a machine without routines. */
export const ROUTINES_PANEL: PanelDefinition = {
    id: ROUTINES_PANEL_KIND,
    icon: Clock,
    minWidth: ROUTINES_PANEL_WIDTH,
    width: ROUTINES_PANEL_WIDTH,
    toolbar: false,
    togglesElsewhere: true,
    group: 'made',
    component: lazyNamed(() => import('@/routines/RoutinesPanel'), 'RoutinesPanel')
};

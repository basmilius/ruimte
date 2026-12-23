import { defineCommand, defineNode, definePanel } from '@ruimte/extension/client';
import { EMPTY_CHECKLIST, type Checklist } from '../shared/checklist';

const panel = definePanel({
    id: 'release',
    title: { t: 'panel.title' },
    icon: 'ship',
    minWidth: 320,
    component: () => import('./ReleasePanel')
});

defineCommand({
    id: 'open',
    title: { t: 'command.open' },
    run: () => panel.open()
});

defineNode<Checklist>({
    id: 'checklist',
    title: { t: 'checklist.title' },
    icon: 'list-checks',
    size: {
        width: 320,
        height: 340
    },
    initialData: EMPTY_CHECKLIST,
    component: () => import('./ChecklistNode')
});

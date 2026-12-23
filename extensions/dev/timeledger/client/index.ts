import { defineCommand, defineExtensionSettings, defineNode, definePanel } from '@ruimte/extension/client';

const panel = definePanel({
    id: 'week',
    title: { t: 'panel.title' },
    icon: 'clock',
    minWidth: 300,
    component: () => import('./WeekPanel')
});

defineNode({
    id: 'total',
    title: { t: 'node.title' },
    icon: 'clock',
    size: { width: 280, height: 190 },
    component: () => import('./TotalNode')
});

defineCommand({
    id: 'open',
    title: { t: 'command.open' },
    run: () => panel.open()
});

defineExtensionSettings({
    component: () => import('./SummarySettings'),
    keywords: ['summary', 'hours', 'week', 'samenvatting', 'uren']
});

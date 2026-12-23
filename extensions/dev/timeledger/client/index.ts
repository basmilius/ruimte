import { defineCommand, defineExtensionSettings, defineNode, definePanel } from '@ruimte/extension/client';
import { SUMMARY_DEFAULTS } from '../shared/summary';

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
    groups: [
        {
            title: { t: 'settings.title' },
            // The machine that counts sends the summary too, also with no window open.
            fields: [
                {
                    key: 'summary',
                    scope: 'machine',
                    type: 'boolean',
                    default: SUMMARY_DEFAULTS.summary,
                    label: { t: 'settings.enabled' },
                    description: { t: 'settings.enabledHint' }
                },
                {
                    key: 'weekday',
                    scope: 'machine',
                    type: 'select',
                    default: SUMMARY_DEFAULTS.weekday,
                    label: { t: 'settings.day' },
                    options: ['1', '2', '3', '4', '5', '6', '7'].map((value) => ({ value, label: { t: `weekday.${value}` } }))
                },
                {
                    key: 'time',
                    scope: 'machine',
                    type: 'time',
                    default: SUMMARY_DEFAULTS.time,
                    label: { t: 'settings.time' },
                    description: { t: 'settings.timeHint' }
                }
            ]
        }
    ]
});

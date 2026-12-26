import { defineBehaviors, type CommandBehavior } from '@/commands/behavior';
import type { MeasureVariant } from '@/measure/scene';

/* Dev only. The module loads on first use, so the recorder only watches a page someone measures; a production build contains it but offers nothing that loads it. */
function measure() {
    return import('@/measure/run');
}

function scene(variant: MeasureVariant): CommandBehavior {
    return { run: () => void measure().then((module) => module.buildMeasureScene(variant)), offered: () => import.meta.env.DEV };
}

export const MEASURE_BEHAVIORS = defineBehaviors({
    'measure-scene': scene('scene'),
    'measure-scene-grid': scene('grid'),
    'measure-scene-files': scene('files'),
    'measure-scene-chats': scene('chats'),
    'measure-scene-terminals': scene('terminals'),
    'measure-copy': { run: () => void measure().then((module) => module.copyMeasurements()), offered: () => import.meta.env.DEV }
});

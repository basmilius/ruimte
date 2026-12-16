import { layoutActions, layoutPreviews } from '../actions/layout-actions.ts';
import { moveActions, movePreviews } from '../actions/move-actions.ts';
import { nodeActions, nodePreviews } from '../actions/node-actions.ts';
import { nodeToolkit } from '../tools/node-tools.ts';
import { defineAgentFeature } from './feature.ts';

export const nodeFeature = defineAgentFeature({
    name: 'node',
    toolkit: nodeToolkit,
    actions: { ...nodeActions, ...layoutActions, ...moveActions },
    previews: [...nodePreviews, ...layoutPreviews, ...movePreviews]
});

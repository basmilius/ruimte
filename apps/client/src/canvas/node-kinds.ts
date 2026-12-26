import { DiagramBody, FileBody, NoteBody, UnknownBody } from '@/canvas/NodeKindBodies';
import { DrawingNode } from '@/canvas/nodes/DrawingNode';
import type { NodeKindDefinition } from '@/registry/node-kinds';

export const CANVAS_NODE_KINDS: readonly NodeKindDefinition[] = [
    { id: 'note', body: NoteBody },
    { id: 'drawing', body: DrawingNode },
    { id: 'diagram', body: DiagramBody },
    { id: 'file', body: FileBody, controls: 'buttons' },
    { id: 'unknown', body: UnknownBody }
];

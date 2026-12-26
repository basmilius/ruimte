import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { DiagramContentSchema, DiagramDocumentSchema } from '@adecore/diagram/protocol';
import { z } from 'zod';
import { ProjectIdSchema, ProjectSaveResultSchema } from './project.ts';
import { RenderSceneResultSchema } from './render.ts';

export {
    DiagramShapeSchema,
    DIAGRAM_SHAPES,
    DiagramDirectionSchema,
    DiagramEdgeStyleSchema,
    DiagramNodeSchema,
    type DiagramNode,
    DiagramGroupSchema,
    DiagramEdgeSchema,
    DiagramMetaSchema,
    DIAGRAM_VERSION,
    DIAGRAM_LIMITS,
    DiagramContentSchema,
    type DiagramContent,
    type DiagramDocument,
    EMPTY_DIAGRAM,
    migrateDiagram,
    diagramProblemIn
} from '@adecore/diagram/protocol';

export const DiagramTargetPayloadSchema = z.object({
    projectId: ProjectIdSchema,
    viewId: z.string().min(1)
});

export const DiagramOpenResultSchema = z.object({
    document: DiagramDocumentSchema
});

export const DiagramSavePayloadSchema = z.object({
    projectId: ProjectIdSchema,
    viewId: z.string().min(1),
    // The rev the client last loaded; the daemon refuses when the file moved on.
    baseRev: z.number().int().nonnegative(),
    content: DiagramContentSchema
});

export const DiagramSaveResultSchema = ProjectSaveResultSchema;

// Duplicating a view: the daemon copies the file under the new id at rev 0.
export const DiagramCopyPayloadSchema = z.object({
    projectId: ProjectIdSchema,
    from: z.string().min(1),
    to: z.string().min(1)
});

// The file changed under the daemon (a hand edit, a git pull, an agent); carries what is on disk now.
export const DiagramChangedEventSchema = z.object({
    projectId: ProjectIdSchema,
    viewId: z.string().min(1),
    document: DiagramDocumentSchema
});

export const DIAGRAM_HOST_REQUEST_SCHEMAS = {
    'diagram.layout': { payload: DiagramTargetPayloadSchema, result: RenderSceneResultSchema },
    'diagram.open': { payload: DiagramTargetPayloadSchema, result: DiagramOpenResultSchema },
    'diagram.save': { payload: DiagramSavePayloadSchema, result: DiagramSaveResultSchema },
    'diagram.close': { payload: DiagramTargetPayloadSchema, result: EmptySchema },
    'diagram.copy': { payload: DiagramCopyPayloadSchema, result: EmptySchema }
} as const;

export const DIAGRAM_HOST_EVENT_SCHEMAS = {
    'diagram.changed': DiagramChangedEventSchema
} as const;

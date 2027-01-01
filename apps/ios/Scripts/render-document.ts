import { drawingScene } from '@adecore/drawing';
import type { DrawingDocument } from '@ruimte/contracts';

(globalThis as typeof globalThis & { ruimteRenderDrawing: (json: string) => string }).ruimteRenderDrawing = (json) =>
    JSON.stringify(drawingScene(JSON.parse(json) as DrawingDocument));

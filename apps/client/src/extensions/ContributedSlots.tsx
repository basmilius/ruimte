import { ErrorBoundary } from '@adecore/ui';
import { createElement, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { useContributions, type CanvasLayerContribution } from '@/state/extension-registry';

/* What extensions draw over the canvas, each behind a boundary of its own so one failure never takes the canvas along. */
export function CanvasLayers({ place, z }: { place: CanvasLayerContribution['place']; z: number }) {
    const { t } = useTranslation('shell');
    const layers = useContributions((state) => state.canvasLayers);

    return layers
        .filter((layer) => layer.place === place)
        .map((layer) => (
            <ErrorBoundary key={layer.id} label={t('extensions.failed')} resetKeys={[layer]} compact>
                <Suspense fallback={null}>{layer.place === 'node' ? null : createElement(layer.component, { z })}</Suspense>
            </ErrorBoundary>
        ));
}

/*
 * What extensions draw for one node, in one wrapper at that node's z-index: over its frame, since it comes
 * later in the DOM, and under every node in front of it. No wrapper at all while no extension draws per node.
 */
export function NodeLayers({ id, z }: { id: string; z: number }) {
    const { t } = useTranslation('shell');
    const layers = useContributions((state) => state.canvasLayers);
    const node = { id };
    const drawn = layers.flatMap((layer) => (layer.place === 'node' ? [layer] : []));

    if (drawn.length === 0) {
        return null;
    }

    return (
        <div data-node-layer={id} className="pointer-events-none absolute top-0 left-0" style={{ zIndex: z }}>
            {drawn.map((layer) => (
                <ErrorBoundary key={layer.id} label={t('extensions.failed')} resetKeys={[layer]} compact>
                    <Suspense fallback={null}>{createElement(layer.component, { node })}</Suspense>
                </ErrorBoundary>
            ))}
        </div>
    );
}

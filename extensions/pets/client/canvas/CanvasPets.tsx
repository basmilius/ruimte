import { useLocale, useNode, type NodeRef } from '@ruimte/extension/client';
import { ErrorBoundary, LazyBoundary, lazyNamed } from '@ruimte/extension/ui';
import { usePetSettings } from '../pet-settings';
import { useLinger } from '../teleport';
import { mayHavePet } from './placement';

const NodePet = lazyNamed(() => import('./PetLayer'), 'NodePet');
const PetLayer = lazyNamed(() => import('./PetLayer'), 'PetLayer');
const PetRoam = lazyNamed(() => import('./PetRoam'), 'PetRoam');

/*
 * Over every node: the pet of a node that just went, and the visitor that may drop by while Pets is
 * off. The figures load only once one of the two can show, so a canvas without either carries none.
 */
export function CanvasPets() {
    const { t } = useLocale();
    const pets = usePetSettings((s) => s.pets);
    const visitor = usePetSettings((s) => s.petsVisitor);
    // Turned off, the layer stays a beam's length, so its pets beam out.
    const shown = useLinger(pets || visitor);

    if (!shown) {
        return null;
    }

    return (
        // Turning either one off and on again tries once more after a failure.
        <ErrorBoundary label={t('pets.failed')} resetKeys={[pets, visitor]} compact>
            <LazyBoundary>
                <PetLayer />
            </LazyBoundary>
        </ErrorBoundary>
    );
}

/* The pet on one node, in that node's own layer, which a person turns on in Settings, Pets. */
export function CanvasNodePet({ node }: { node: NodeRef }) {
    const { t } = useLocale();
    const kind = useNode(node.id).kind;
    const on = usePetSettings((s) => s.pets && s.petsPlace === 'nodes');
    // Turned off, or sent to the bottom of the screen, the pet beams out first.
    const shown = useLinger(on);

    if (!shown || !mayHavePet({ kind })) {
        return null;
    }

    return (
        <ErrorBoundary label={t('pets.failed')} resetKeys={[on]} compact>
            <LazyBoundary>
                <NodePet id={node.id} on={on} />
            </LazyBoundary>
        </ErrorBoundary>
    );
}

/* Pets along the bottom of the screen, which a person picks in Settings, Pets: over the canvas, in its cell's overlay, under the dock. */
export function CanvasRoamingPets() {
    const { t } = useLocale();
    const roaming = usePetSettings((s) => s.pets && s.petsPlace === 'screen');
    const shown = useLinger(roaming);

    if (!shown) {
        return null;
    }

    return (
        <ErrorBoundary label={t('pets.failed')} resetKeys={[roaming]} compact>
            <LazyBoundary>
                <PetRoam leaving={!roaming} />
            </LazyBoundary>
        </ErrorBoundary>
    );
}

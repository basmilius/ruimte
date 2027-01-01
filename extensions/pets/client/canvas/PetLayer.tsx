import { nodeColorValue, useCanvasView, useInView, useNodes, type NodeInfo } from '@ruimte/extension/client';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { KidRow } from '../KidRow';
import type { PetLook } from '../paint';
import { usePetSettings } from '../pet-settings';
import { PET_HEIGHT, PET_PAINT_WIDTH, type PetMood } from '../pet-state';
import { PetFigure } from '../PetFigure';
import { useDeparting } from '../teleport';
import { usePetLook } from '../use-pet-look';
import { PetButton } from './PetButton';
import { petBlocked, petCrowded, petNodeKey, petNodeOf, petPlace, type Standing } from './placement';
import { useNodePet } from './use-node-pet';
import { createVisitor, VISIT_MS, visitSpot, type VisitSpot } from './visitor';
import './pets.css';

const visitor = createVisitor({
    setTimeout: (run, ms) => window.setTimeout(run, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
    random: Math.random
});

/* What a pet on its node looked like last, so the canvas-wide layer can beam it out once its node and the layer of that node are gone. */
interface LastSeen {
    standing: Standing;
    kids: readonly PetMood[];
    crowded: boolean;
    accent: string | undefined;
}

const lastSeen = new Map<string, LastSeen>();

function accentOf(node: NodeInfo): string | undefined {
    return node.color === null ? undefined : nodeColorValue(node.color);
}

/* A pet and its kids where its node stands, or stood; `children` is what takes a press, which one on its way out has none of. */
function PetBox({
    id,
    look,
    last,
    beam,
    inView,
    children
}: {
    id: string;
    look: PetLook;
    last: LastSeen;
    beam: 'in' | 'out' | undefined;
    inView: boolean;
    children?: ReactNode;
}) {
    const place = petPlace(petNodeOf(last.standing.node));

    return (
        <div
            data-pet-box={id}
            data-pet-leaving={beam === 'out' || undefined}
            className="absolute"
            style={{ left: place.x, top: place.y, width: PET_PAINT_WIDTH, height: PET_HEIGHT }}
        >
            {inView && <KidRow id={id} look={look} moods={last.kids} accent={last.accent} beam={beam} />}
            {inView && (
                // Positioned as its kids are, so it stands in front of them.
                <div className="relative">
                    <PetFigure look={look} mood={last.standing.pet.mood} crowded={last.crowded} accent={last.accent} beam={beam} />
                </div>
            )}
            {children}
        </div>
    );
}

/*
 * The pet of one node, drawn in that node's own layer, so a node in front covers it and its bubble as it
 * covers the node. Only its figure takes a press, and not even that where the figure stands on another
 * node (`blocked`) or while a line is being aimed, so a press on that node, or on the canvas for the line,
 * still lands there. The bubble is paint and never takes one; where a node lies over the pet's head
 * (`crowded`) it goes beside the pet. The kids of its sub-agents stand in a row behind it, paint only.
 */
export function NodePet({ id, on }: { id: string; on: boolean }) {
    const nodes = useNodes();
    const boxes = nodes.map(petNodeOf);
    const key = petNodeKey(nodes);
    const ownPets = new Set(key === '' ? [] : key.split('\n'));
    const aiming = useCanvasView((view) => view.gesture === 'line');
    const { kids, shown, beam, pet, look } = useNodePet(id, ownPets, on);
    // A pet off screen keeps no beat; it stands where it was once its node comes back in view.
    const inView = useInView({ id });
    const blocked = petBlocked(boxes, id);
    const crowded = petCrowded(boxes, id);
    const leaving = beam === 'out';
    const last = shown === null ? null : { standing: shown, kids, crowded, accent: accentOf(shown.node) };

    useEffect(() => {
        if (last === null || leaving) {
            lastSeen.delete(id);
        } else {
            lastSeen.set(id, last);
        }
    });

    if (last === null || pet === null) {
        return null;
    }

    return (
        <PetBox id={id} look={look} last={last} beam={beam} inView={inView}>
            {/* A pet on its way out is only a picture: it leads nowhere any more. */}
            {!leaving && <PetButton node={last.standing.node} mood={pet.mood} blocked={blocked} passes={blocked || aiming} />}
        </PetBox>
    );
}

/* The pet of a node that went, or that a collapsed group hid, beamed out as it was last seen: its node's own layer went with it. */
function DepartedPet({ id }: { id: string }) {
    const [last] = useState(() => lastSeen.get(id) ?? null);
    const look = usePetLook(last?.standing.pet.agent, id);

    useEffect(
        () => () => {
            // Unless the node came back meanwhile and its pet stands there again.
            if (lastSeen.get(id) === last) {
                lastSeen.delete(id);
            }
        },
        [id, last]
    );

    if (last === null) {
        return null;
    }

    return <PetBox id={id} look={look} last={last} beam="out" inView />;
}

/* For a beam's length, a pet for every node that left, so it beams out where it stood. */
function DepartedPets() {
    const key = petNodeKey(useNodes());
    const { all, gone } = useDeparting(key === '' ? [] : key.split('\n'));
    const drawn = useRef(all);

    useEffect(() => {
        drawn.current = all;
    });

    // A canvas that closes takes its nodes along without a `DepartedPet` to forget them.
    useEffect(
        () => () => {
            for (const id of drawn.current) {
                lastSeen.delete(id);
            }
        },
        []
    );

    return [...gone].map((id) => <DepartedPet key={id} id={id} />);
}

/*
 * Looks over the canvas once, for a place a visitor can stand. Mounted only for that look: whatever reads the nodes and the
 * view draws again with every step of a pan, and a visit comes once in twenty minutes at most.
 */
function VisitLook({ onLooked }: { onLooked(spot: VisitSpot | null): void }) {
    const boxes = useNodes().map(petNodeOf);
    const { visible, gesture } = useCanvasView((each) => each);
    const looked = useRef(false);

    useEffect(() => {
        if (looked.current) {
            return;
        }

        looked.current = true;
        onLooked(gesture === 'none' ? visitSpot(boxes, { x: visible.x, y: visible.y, w: visible.width, h: visible.height }, Math.random) : null);
    });

    return null;
}

/* Now and then, while Pets is off, a pet stands beside a node for a moment and goes again. It takes no press and asks nothing. */
function PetVisitor() {
    const [visit, setVisit] = useState<VisitSpot | null>(null);
    // Set while the clock waits for this canvas to say whether it has room.
    const [asked, setAsked] = useState<{ pass(): void } | null>(null);
    // From the set the node it visits would have, so a visitor is one of the figures a person picked.
    const look = usePetLook(undefined, visit?.nodeId ?? '');

    useEffect(
        () =>
            visitor.host((pass) => {
                if (document.visibilityState === 'visible') {
                    setAsked({ pass });
                } else {
                    pass();
                }
            }),
        []
    );

    useEffect(() => {
        if (visit === null) {
            return;
        }

        const leave = setTimeout(() => setVisit(null), VISIT_MS);

        return () => clearTimeout(leave);
    }, [visit]);

    if (asked !== null) {
        return (
            <VisitLook
                onLooked={(spot) => {
                    setAsked(null);
                    setVisit(spot);

                    if (spot === null) {
                        asked.pass();
                    }
                }}
            />
        );
    }
    if (visit === null) {
        return null;
    }
    return (
        <div
            className="pet-visitor"
            // The fade runs over the visit, so the figure is gone when the visit ends.
            style={{ left: visit.x, top: visit.y, '--pet-visit-duration': `${VISIT_MS}ms` } as CSSProperties}
            aria-hidden
        >
            <PetFigure look={look} mood="visiting" crowded={false} />
        </div>
    );
}

/*
 * What of the pets stands over every node of a canvas, in its world so it pans and zooms with the nodes:
 * the pet of a node that just went, and the visitor. A pet on a node that is there stands in that node's own layer (`NodePet`).
 */
export function PetLayer() {
    const pets = usePetSettings((s) => s.pets);
    const visitorOn = usePetSettings((s) => s.petsVisitor);
    const onNodes = usePetSettings((s) => s.pets && s.petsPlace === 'nodes');

    return (
        <>
            {onNodes && <DepartedPets />}
            {!pets && visitorOn && <PetVisitor />}
        </>
    );
}

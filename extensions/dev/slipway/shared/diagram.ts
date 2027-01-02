import type { Diagram, DiagramEdge, DiagramNode } from '@ruimte/extension/client';
import { STEPS, type Step } from './checklist';

export type Picture = Pick<Diagram, 'title' | 'nodes' | 'edges'>;

export interface PictureOf {
    title: string;
    since: string;
    commits: string;
    done: readonly Step[];
    label(step: Step): string;
    details: Partial<Record<Step, string>>;
}

const EDGES: DiagramEdge[] = [
    { from: 'since', to: 'commits' },
    { from: 'commits', to: 'notes' },
    { from: 'notes', to: 'changelog' },
    { from: 'notes', to: 'report' },
    { from: 'changelog', to: 'branch' },
    { from: 'branch', to: 'push' }
];

export function drawRelease(release: PictureOf): Picture {
    const next = STEPS.find((step) => !release.done.includes(step));

    const nodes: DiagramNode[] = [
        { id: 'since', label: release.since, shape: 'pill', tone: 'green' },
        { id: 'commits', label: release.commits, shape: 'cylinder', tone: 'green' },
        ...STEPS.map((step): DiagramNode => {
            const detail = release.details[step];

            return {
                id: step,
                label: release.label(step),
                ...(detail === undefined ? {} : { sub: detail }),
                shape: 'round',
                tone: release.done.includes(step) ? 'green' : step === next ? 'accent' : 'muted'
            };
        })
    ];

    return { title: release.title, nodes, edges: EDGES };
}

/** The picture in the diagram as it is now: what the person moved keeps its place, and what they added stays. */
export function withPicture(diagram: Diagram, picture: Picture): Diagram {
    const own = new Set(picture.nodes.map((node) => node.id));
    const places = new Map(diagram.nodes.map((node) => [node.id, node.pos]));

    return {
        ...diagram,
        title: picture.title,
        nodes: [
            ...picture.nodes.map((node) => {
                const pos = places.get(node.id);

                return pos === undefined ? node : { ...node, pos };
            }),
            ...diagram.nodes.filter((node) => !own.has(node.id))
        ],
        edges: [...picture.edges, ...diagram.edges.filter((edge) => !own.has(edge.from) || !own.has(edge.to))]
    };
}

import type { HomeCard } from '@ruimte/contracts';
import { useUiProjects } from '@/project/ui-projects';
import { cardPort } from './card-port';
import { UiBlockView } from './ui-block/UiBlockView';

/* The body of a card, in a chunk of its own with the renderers a chat draws a block with. */
export function CardBlock({ endpointId, card, closed }: { endpointId: string; card: HomeCard; closed: string | null }) {
    const project = useUiProjects(endpointId);
    // What was read of one project says nothing about another, also under the same card.
    const name = JSON.stringify(['home', endpointId, card.projectId ?? null, card.id]);

    return <UiBlockView key={name} block={card.block} name={name} port={cardPort(endpointId, card)} project={project} closed={closed} />;
}

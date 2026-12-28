import type { HomeCard } from '@ruimte/contracts';
import { cardPort } from './card-port';
import { UiBlockView } from './ui-block/UiBlockView';

/* The body of a card, in a chunk of its own with the renderers a chat draws a block with. */
export function CardBlock({ endpointId, card }: { endpointId: string; card: HomeCard }) {
    return <UiBlockView block={card.block} name={`home:${endpointId}:${card.id}`} port={cardPort(endpointId, card)} />;
}

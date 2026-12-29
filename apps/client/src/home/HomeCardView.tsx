import { Card, ErrorBoundary, Icon, LazyBoundary, lazyNamed, Skeleton } from '@adecore/ui';
import type { HomeCard } from '@ruimte/contracts';
import clsx from 'clsx';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { useFolded, useHome } from '@/state/home';
import { useProjectList } from '@/state/project-list';
import { cardIconOf, toneClassOf } from './card-icons';
import type { Arrival } from './use-arrivals';

const CardBlock = lazyNamed(() => import('./CardBlock'), 'CardBlock');

function CardProject({ endpointId, projectId }: { endpointId: string; projectId: string }) {
    const summary = useProjectList((state) => state.projects.find((row) => row.endpointId === endpointId && row.summary.projectId === projectId)?.summary);

    if (summary === undefined) {
        return null;
    }

    return (
        <span className="flex min-w-0 items-center gap-1.5">
            <ProjectGlyph
                projectId={projectId}
                endpointId={endpointId}
                icon={summary.icon}
                color={summary.color}
                scratch={summary.scratch === true}
                size={14}
            />
            <span className="max-w-40 truncate">{summary.name}</span>
        </span>
    );
}

/* Cards that come at once follow each other in, and a full page does not keep the last one waiting. */
const STAGGER_MS = 90;
const MOST_DELAYED = 6;

/* Holds the place of what the agent still writes. */
function EmptyBody() {
    return (
        <div aria-busy className="flex h-24 flex-col gap-3 px-4 pt-2">
            <Skeleton className="w-4/5" />
            <Skeleton className="w-3/5" />
            <Skeleton className="w-2/3" />
        </div>
    );
}

interface HomeCardViewProps {
    endpointId: string;
    card: HomeCard;
    /* How it comes in; null for one that stood there on the page a person last saw. */
    arrival: Arrival | null;
    /* What it says is new since that page: the first thing it says, or something else than before. */
    changed: 'filled' | 'rewritten' | null;
    /* The page is no longer followed, so what the card says may be from before. */
    old: boolean;
    /* Why the machine can be asked nothing now, or null. */
    closed: string | null;
}

export function HomeCardView({ endpointId, card, arrival, changed, old, closed }: HomeCardViewProps) {
    const place = `cards:${endpointId}`;
    const folded = useFolded(place, card.id);
    const icon = cardIconOf(card);

    return (
        <Card.Root
            collapsible
            open={!folded}
            onOpenChange={(open) => useHome.getState().setFolded(place, card.id, !open)}
            className={clsx('relative shrink-0', arrival !== null && (arrival.opens ? 'home-card-in' : 'home-card-shown'))}
            style={arrival === null ? undefined : { animationDelay: `${Math.min(arrival.turn, MOST_DELAYED) * STAGGER_MS}ms` }}
        >
            {changed === 'rewritten' && <span key={card.revision} aria-hidden className="home-card-changed" />}
            <Card.Header
                title={
                    <span className="flex min-w-0 items-center gap-2">
                        {icon !== null && <Icon icon={icon} size={16} className={clsx('shrink-0', toneClassOf(card))} />}
                        <span className="min-w-0 truncate">{card.title}</span>
                    </span>
                }
            >
                {card.note !== undefined && <span className={clsx(old && 'opacity-50')}>{card.note}</span>}
                {card.projectId !== undefined && <CardProject endpointId={endpointId} projectId={card.projectId} />}
            </Card.Header>
            <Card.Body flush>
                {card.detail !== undefined && <p className="px-4 pb-2 text-xs text-text-muted">{card.detail}</p>}
                {card.pending === true ? (
                    <EmptyBody />
                ) : (
                    <div className={clsx(changed === 'filled' && 'home-card-filled')}>
                        <ErrorBoundary label={card.title} compact resetKeys={[card.revision]}>
                            <LazyBoundary fallback={<EmptyBody />}>
                                <CardBlock endpointId={endpointId} card={card} closed={closed} />
                            </LazyBoundary>
                        </ErrorBoundary>
                    </div>
                )}
            </Card.Body>
        </Card.Root>
    );
}

import { Card, ErrorBoundary, Icon, LazyBoundary, Tooltip, lazyNamed } from '@adecore/ui';
import type { HomeCard } from '@ruimte/contracts';
import clsx from 'clsx';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { useFolded, useHome } from '@/state/home';
import { useProjectList } from '@/state/project-list';
import { cardIconOf, toneClassOf } from './card-icons';

const CardBlock = lazyNamed(() => import('./CardBlock'), 'CardBlock');

function CardProject({ endpointId, projectId }: { endpointId: string; projectId: string }) {
    const summary = useProjectList((state) => state.projects.find((row) => row.endpointId === endpointId && row.summary.projectId === projectId)?.summary);

    if (summary === undefined) {
        return null;
    }

    return (
        <Tooltip label={summary.name}>
            <span role="img" aria-label={summary.name} className="inline-flex shrink-0">
                <ProjectGlyph
                    projectId={projectId}
                    endpointId={endpointId}
                    icon={summary.icon}
                    color={summary.color}
                    scratch={summary.scratch === true}
                    size={14}
                />
            </span>
        </Tooltip>
    );
}

interface HomeCardViewProps {
    endpointId: string;
    card: HomeCard;
    /* New or moved since the page a person last saw. */
    arrived: boolean;
    /* The machine is away, so what the card says may be from before. */
    away: boolean;
}

export function HomeCardView({ endpointId, card, arrived, away }: HomeCardViewProps) {
    const place = `cards:${endpointId}`;
    const folded = useFolded(place, card.id);
    const icon = cardIconOf(card);

    return (
        <Card.Root
            collapsible
            open={!folded}
            onOpenChange={(open) => useHome.getState().setFolded(place, card.id, !open)}
            className={clsx('shrink-0', arrived && 'motion-safe:animate-[home-card-in_240ms_ease-out]')}
        >
            <Card.Header
                title={
                    <span className="flex min-w-0 items-center gap-2">
                        {icon !== null && <Icon icon={icon} size={16} className={clsx('shrink-0', toneClassOf(card))} />}
                        <span className="min-w-0 truncate">{card.title}</span>
                    </span>
                }
            >
                {card.note !== undefined && <span className={clsx(away && 'opacity-50')}>{card.note}</span>}
                {card.projectId !== undefined && <CardProject endpointId={endpointId} projectId={card.projectId} />}
            </Card.Header>
            <Card.Body flush>
                {card.detail !== undefined && <p className="px-4 pb-2 text-xs text-text-muted">{card.detail}</p>}
                <ErrorBoundary label={card.title} compact resetKeys={[card.revision]}>
                    <LazyBoundary fallback={<div className="h-16" />}>
                        <CardBlock endpointId={endpointId} card={card} />
                    </LazyBoundary>
                </ErrorBoundary>
            </Card.Body>
        </Card.Root>
    );
}

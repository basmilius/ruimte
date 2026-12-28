import { ErrorBoundary, LazyBoundary, lazyNamed, useContentSize } from '@adecore/ui';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { placeCards, type ColumnCount } from './columns';
import { EmptySecond, PageFailure, StartTiles } from './EmptyPage';
import { useHomeHolds, useHomeMachine } from './home-machine';
import { HomeCardView } from './HomeCardView';
import { HomeDialogs } from './HomeDialogs';
import { OwnColumn } from './OwnColumn';
import { PageHeading } from './PageHeading';
import { Pager } from './Pager';
import { usePager } from './pager-state';
import { hasPage, useHomePage } from './pages';
import { useArrivals } from './use-arrivals';

const Dock = lazyNamed(() => import('./Dock'), 'Dock');

/*
 * What a window shows outside a project: Ruimte's own column over every machine, and the two columns an agent
 * writes for this device, with the prompt box of the Home chat over them.
 */
export function HomeScreen() {
    const { t } = useTranslation('home');
    const { machine, machines } = useHomeMachine();
    useHomeHolds(machine?.id ?? null);
    const page = useHomePage(machine?.id ?? null);
    const document = page.state?.document ?? null;
    const arrived = useArrivals(machine?.id ?? '', document);
    const count = usePager((state) => state.count);
    const [measureDock, dock] = useContentSize();
    const old = page.standing === 'away' || page.standing === 'failed';
    const closed =
        page.standing === 'ready' ? null : page.failure !== null ? t('page.failed', { reason: page.failure }) : t('box.away', { machine: machine?.name ?? '' });

    const layOut = (columns: ColumnCount) => {
        if (machine === null || document === null || page.state === null || !hasPage(page.state)) {
            return { lead: null, first: <StartTiles />, second: <EmptySecond page={page} machine={machine} machines={machines} /> };
        }

        const placed = placeCards(document.cards, columns);
        const draw = (cards: typeof document.cards) =>
            cards.map((card) => (
                <HomeCardView key={`${machine.id}:${card.id}`} endpointId={machine.id} card={card} arrived={arrived.has(card.id)} old={old} closed={closed} />
            ));

        return {
            lead: (
                <>
                    {page.failure !== null && <PageFailure endpointId={machine.id} reason={page.failure} />}
                    <PageHeading document={document} count={columns} old={old} />
                    {draw(placed.wide)}
                </>
            ),
            first: draw(placed.first),
            second: draw(placed.second)
        };
    };

    return (
        <div className="relative h-full min-w-0" style={{ '--home-dock': `${dock.height}px` } as CSSProperties}>
            <Pager
                own={
                    <ErrorBoundary label={t('own.failed')}>
                        <OwnColumn homeChatId={page.state?.chat?.chatId ?? null} />
                    </ErrorBoundary>
                }
                page={layOut}
                covered={machine === null ? 0 : dock.height + 24}
            />
            {machine !== null && (
                <div
                    className="pointer-events-none absolute bottom-4 z-10"
                    style={count === 3 ? { left: 'calc(clamp(296px, 24%, 328px) + 24px)', right: 24 } : { left: 16, right: 16 }}
                >
                    <div ref={measureDock} className="mx-auto max-w-[680px]">
                        <ErrorBoundary label={t('box.failed')} compact resetKeys={[machine.id]}>
                            <LazyBoundary fallback={<div className="h-28" />}>
                                <Dock machine={machine} page={page} />
                            </LazyBoundary>
                        </ErrorBoundary>
                    </div>
                </div>
            )}
            <HomeDialogs machineId={machine?.id ?? null} />
        </div>
    );
}

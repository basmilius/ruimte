import { useChats } from '@adecore/agents-react/state';
import { ErrorBoundary, LazyBoundary, lazyNamed, useContentSize } from '@adecore/ui';
import clsx from 'clsx';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { endpointKey } from '@/state/keys';
import { HOME_COLUMNS, placeCards, type ColumnCount } from './columns';
import { EmptySecond, PageFailure, StartTiles } from './EmptyPage';
import { useHomeHolds, useHomeMachine } from './home-machine';
import { HomeCardView } from './HomeCardView';
import { HomeDialogs } from './HomeDialogs';
import { OwnColumn } from './OwnColumn';
import { PageHeading } from './PageHeading';
import { Pager } from './Pager';
import { showColumn } from './pager-state';
import { hasPage, useHomePage } from './pages';
import { useArrivals } from './use-arrivals';

const Dock = lazyNamed(() => import('./Dock'), 'Dock');

interface HomeScreenProps {
    /* How many of the three columns are in view. With all of them, the first is the sidebar beside this screen. */
    count: ColumnCount;
    /* What the first column is drawn into, wherever it stands. */
    ownHost: HTMLElement;
}

/*
 * What a window shows outside a project: Ruimte's own column over every machine, and the two columns an agent
 * writes for this device, with the prompt box over them.
 */
export function HomeScreen({ count, ownHost }: HomeScreenProps) {
    const { t } = useTranslation('home');
    const { machine, machines } = useHomeMachine();
    useHomeHolds(machine?.id ?? null);
    const page = useHomePage(machine?.id ?? null);
    const document = page.state?.document ?? null;
    const { arrived, changed, cards: seen } = useArrivals(machine?.id ?? '', document);
    const [measureDock, dock] = useContentSize();
    const homeChat = page.state?.chat?.chatId;
    const working = useChats(
        (state) => machine !== null && homeChat !== undefined && state.statusByKey[endpointKey(machine.id, homeChat)]?.info.status === 'running'
    );
    const old = page.standing === 'away' || page.standing === 'failed';
    const closed =
        page.standing === 'ready' ? null : page.failure !== null ? t('page.failed', { reason: page.failure }) : t('box.away', { machine: machine?.name ?? '' });

    const empty = page.state === null || !hasPage(page.state);

    const layOut = () => {
        if (machine === null || document === null || empty) {
            return { lead: null, first: <StartTiles />, second: <EmptySecond page={page} machine={machine} machines={machines} /> };
        }

        const placed = placeCards(document.cards, count);
        const draw = (cards: typeof document.cards) =>
            cards.map((card) => (
                <HomeCardView
                    // A card laid out again starts over, or its animation would not run a second time.
                    key={`${machine.id}:${card.id}:${seen.get(card.id)?.laid ?? 0}`}
                    endpointId={machine.id}
                    card={card}
                    arrival={arrived.get(card.id) ?? null}
                    changed={changed.get(card.id) ?? null}
                    old={old}
                    closed={closed}
                />
            ));

        return {
            lead: (
                <>
                    {page.failure !== null && <PageFailure endpointId={machine.id} reason={page.failure} />}
                    <PageHeading document={document} count={count} old={old} />
                    {draw(placed.wide)}
                </>
            ),
            first: draw(placed.first),
            second: draw(placed.second)
        };
    };

    return (
        <div data-home-page className="relative h-full min-w-0" style={{ '--home-dock': `${dock.height}px` } as CSSProperties}>
            {working && <div aria-hidden className="home-working" />}
            {createPortal(
                // A control in the column out of view brings it in view once it has the focus.
                <div onFocus={() => showColumn(0)}>
                    <ErrorBoundary label={t('own.failed')}>
                        <OwnColumn machine={page.standing === 'ready' ? machine : null} home={page.state} startsOnPage={empty && count > 1} />
                    </ErrorBoundary>
                </div>,
                ownHost
            )}
            <Pager count={count} ownHost={ownHost} page={layOut()} covered={machine === null ? 0 : dock.height + 24} />
            {machine !== null && (
                <div className={clsx('pointer-events-none absolute bottom-4 z-10', count === HOME_COLUMNS ? 'inset-x-6' : 'inset-x-4')}>
                    <div ref={measureDock} data-home-dock className="mx-auto max-w-[680px]">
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

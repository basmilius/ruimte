import { ErrorBoundary, Flyout } from '@adecore/ui';
import { useEffect, useEffectEvent, useRef } from 'react';
import { closeRoutineForm, useRoutineForm, type RoutineFormRequest } from '@/routines/form-state';
import { RoutineCardBody } from '@/routines/RoutineCard';
import { RoutineFormCard } from '@/routines/RoutineFormCard';
import { RoutineMachineScope } from '@/routines/RoutineMachineScope';
import { routineKey, type RoutineItem, type RowClock } from '@/routines/rows';
import { closeRoutineCard, type RoutineCard } from '@/state/routines-panel';
import { failed } from '@/surface/surface-failure';

interface RoutineFlyoutProps {
    /* The panel is on screen, so something may stand beside it. */
    shown: boolean;

    beside: Element | null;
    anchor: HTMLElement | null;
    clock: RowClock;

    /* Goes before the card, which comes back once an edit is given up. */
    request: RoutineFormRequest | null;
    formEndpointId: string;

    card: RoutineCard | null;
    item: RoutineItem | null;

    /* Whether the row was pressed with the keyboard, which takes the focus along. True once per press. */
    takeFocus(): boolean;

    onPrevious: (() => void) | null;
    onNext: (() => void) | null;
    onRemove(item: RoutineItem): void;
}

/* What opens from the panel: the card of a routine or the form, one at a time. */
export function RoutineFlyout({
    shown,
    beside,
    anchor,
    clock,
    request,
    formEndpointId,
    card,
    item,
    takeFocus,
    onPrevious,
    onNext,
    onRemove
}: RoutineFlyoutProps) {
    const round = useRoutineForm((state) => state.round);
    const formExpanded = useRoutineForm((state) => state.expanded);
    const popup = useRef<HTMLDivElement>(null);
    const open = shown && beside !== null && (request !== null || (card !== null && item !== null));
    const expanded = request !== null ? formExpanded : (card?.expanded ?? false);

    const focusSwitched = useEffectEvent((): void => {
        if (popup.current !== null && takeFocus()) {
            popup.current.focus();
        }
    });

    // A card that is open already gets no first focus of its own when another row takes its place.
    useEffect(() => focusSwitched(), [card]);

    const focusAfterForm = useEffectEvent((): void => {
        if (open && request === null && document.activeElement === document.body) {
            popup.current?.focus();
        }
    });

    // The button that saved or canceled went with the form, and the focus with it.
    useEffect(() => focusAfterForm(), [request]);

    return (
        <Flyout.Root
            open={open}
            beside={beside}
            expanded={expanded}
            dismissible={request === null}
            onOpenChange={(_open, { reason }) => {
                // Escape gives up an edit alone, so the card it came from is back.
                const onlyForm = request !== null && reason === 'escape-key';
                closeRoutineForm();

                if (!onlyForm) {
                    closeRoutineCard();
                }
            }}
        >
            <Flyout.Popup
                ref={popup}
                anchor={anchor}
                // The card itself, so a second Enter presses nothing in it. A window holds the focus however it was opened.
                initialFocus={() => (takeFocus() || expanded ? popup.current : false)}
            >
                <ErrorBoundary label={failed('routines')} resetKeys={[request, card?.routineId ?? null]} className="min-h-0 grow">
                    {request !== null ? (
                        <RoutineFormCard endpointId={formEndpointId} request={request} round={round} expanded={expanded} />
                    ) : (
                        card !== null &&
                        item !== null && (
                            <RoutineMachineScope endpointId={item.endpointId}>
                                <RoutineCardBody
                                    key={routineKey(item)}
                                    item={item}
                                    card={card}
                                    clock={clock}
                                    onPrevious={onPrevious}
                                    onNext={onNext}
                                    onRemove={() => onRemove(item)}
                                />
                            </RoutineMachineScope>
                        )
                    )}
                </ErrorBoundary>
            </Flyout.Popup>
        </Flyout.Root>
    );
}

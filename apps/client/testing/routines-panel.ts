import { clickOn, until } from './dom';
import { buttonWithText } from './dom-helpers';

/* The button of Routines in the rail, in a project as well as on Home. */
export function routinesButton(): HTMLButtonElement | null {
    return document.querySelector<HTMLButtonElement>('button[aria-label^="Routines"]');
}

/* The side panel while it shows Routines. One that slides shut keeps its contents a while, so its button says it. */
export function routinesPanel(): HTMLElement | null {
    return routinesButton()?.dataset.active === 'true' ? document.querySelector<HTMLElement>('[data-surface="panel"]') : null;
}

export async function openRoutines(): Promise<void> {
    await until(() => routinesButton() !== null);
    await clickOn(routinesButton());
    await until(() => routinesPanel() !== null);
}

/* A row of the panel, by what it says. */
export function routineRow(text: string): HTMLButtonElement | null {
    return [...document.querySelectorAll<HTMLButtonElement>('[data-routine-row]')].find((row) => row.textContent?.includes(text)) ?? null;
}

/* What the panel lists under a heading, one text per row; empty without that heading. */
export function rowsUnder(heading: string): string[] {
    return [...(routinesPanel()?.querySelectorAll(`section[aria-label="${heading}"] [data-routine-row]`) ?? [])].map((row) => row.textContent ?? '');
}

/* The card or the form beside the panel, by its title. */
export function routineCard(title: string): HTMLElement | null {
    return (
        [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
            (card) => document.getElementById(card.getAttribute('aria-labelledby') ?? '')?.textContent === title
        ) ?? null
    );
}

export async function openRoutineRow(text: string, title = text): Promise<HTMLElement> {
    await until(() => routineRow(text) !== null);
    await clickOn(routineRow(text));
    await until(() => routineCard(title) !== null);

    return routineCard(title)!;
}

export function routinesViewButton(view: 'Next' | 'Week' | 'Results'): HTMLButtonElement | null {
    const panel = routinesPanel();

    return panel === null ? null : buttonWithText(view, panel);
}

/* The splash screen is a script of its own (`main.ts`), so the app tells it over the page. */
export const APP_ARRIVED = 'ruimte:app-arrived';

export function announceArrival(): void {
    globalThis.dispatchEvent?.(new Event(APP_ARRIVED));
}

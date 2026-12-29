/* The splash screen is a script of its own (`main.ts`), so the app tells it over the page. */
const APP_ARRIVED = 'ruimte:app-arrived';

export function announceArrival(): void {
    globalThis.dispatchEvent?.(new Event(APP_ARRIVED));
}

/* Whether an error kept the app from drawing anything. Once it drew, its own error screens say so themselves. */
function endsStart(event: Event): boolean {
    const { target } = event;
    const failed = target instanceof HTMLScriptElement || event instanceof ErrorEvent;

    return failed && !document.getElementById('root')?.hasChildNodes();
}

/* Hears once that a start ended: the app has something to show, or it failed before it could show anything. */
export function watchArrival(page: Window, arrived: () => void): void {
    const done = new AbortController();

    const end = (): void => {
        done.abort();
        arrived();
    };

    page.addEventListener(APP_ARRIVED, end, { signal: done.signal });
    // Captured, since a script that does not load says so on its own element and that does not bubble.
    page.addEventListener(
        'error',
        (event) => {
            if (endsStart(event)) {
                end();
            }
        },
        { signal: done.signal, capture: true }
    );
}

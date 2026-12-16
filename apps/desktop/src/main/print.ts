import { PRINT_PAGE_SIZES, type PrintToPdfOptions } from '@ruimte/desktop-bridge';
import type { DesktopIpc } from './ipc';

/* The options as the page sent them, held to the few a print takes, since the preload hands them over as they came. */
export function parsePrintToPdfOptions(value: unknown): PrintToPdfOptions {
    const options = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    const pageSize = PRINT_PAGE_SIZES.find((size) => size === options.pageSize);

    if (pageSize === undefined) {
        throw new Error(`No page size ${String(options.pageSize)}`);
    }

    return { pageSize, landscape: options.landscape === true, margins: options.margins === 'none' ? 'none' : 'default' };
}

export function installPrint(ipc: DesktopIpc): void {
    // Prints only the window that asks, as its print styles show it, so nothing of another window or a browser node ends up in it.
    ipc.handle('print:to-pdf', async (event, value: unknown) => {
        if (!ipc.senderWindow(event)) {
            throw new Error('Only a window of Ruimte prints itself');
        }

        const options = parsePrintToPdfOptions(value);
        const pdf = await event.sender.printToPDF({
            pageSize: options.pageSize,
            landscape: options.landscape,
            printBackground: true,
            // Electron's own margins are the default, in inches.
            ...(options.margins === 'none' ? { margins: { top: 0, bottom: 0, left: 0, right: 0 } } : {})
        });

        return new Uint8Array(pdf);
    });
}

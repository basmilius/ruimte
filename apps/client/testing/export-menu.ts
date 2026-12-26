import { afterEach, beforeEach } from 'bun:test';
import { act } from 'react';
import { contribute } from '@/state/extension-registry';
import { clickOn, until } from './dom';
import { menuItem } from './dom-helpers';

/*
 * Around every test of the `describe` that calls it: an extension's row "Export to PDF" in the export menu, and
 * "Translate the view" in the view menu. Answers the targets the export ran on, empty at the start of a test.
 */
export function contributeExportRow(): readonly unknown[] {
    const ran: unknown[] = [];
    let withdraw: (() => void)[] = [];

    beforeEach(async () => {
        ran.length = 0;

        await act(async () => {
            withdraw = [
                contribute('slotEntries', {
                    id: 'a/export',
                    kind: 'action',
                    title: 'Export to PDF',
                    slots: { exportMenu: true },
                    run: (context) => void ran.push((context as { target: unknown }).target)
                }),
                contribute('slotEntries', { id: 'a/rename', kind: 'action', title: 'Translate the view', slots: { viewMenu: true }, run: () => undefined })
            ];
        });
    });

    afterEach(async () => {
        await act(async () => withdraw.forEach((dispose) => dispose()));
    });

    return ran;
}

/* The export menu of the dock inside `within`, open with Ruimte's own rows in it. */
export async function openExportMenu(within: ParentNode): Promise<void> {
    await clickOn(within.querySelector('button[aria-label="Export"]'));
    await until(() => menuItem('Save SVG') !== null);
}

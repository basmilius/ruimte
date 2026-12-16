import { expect, test } from 'bun:test';
import { windowDialogs } from '@/registry/dialogs';

// The unit preload installs the window's wiring as `main.tsx` does; a later dialog stacks above an earlier one.
test('the window mounts the toasts after the palette, settings, usage and models, so a toast shows above them', () => {
    const order = windowDialogs.all().map((dialog) => dialog.id);
    const toasts = order.indexOf('toasts');

    expect(toasts).toBeGreaterThan(-1);
    for (const id of ['palette', 'settings', 'usage', 'models']) {
        expect(order.indexOf(id)).toBeGreaterThan(-1);
        expect(order.indexOf(id)).toBeLessThan(toasts);
    }
});

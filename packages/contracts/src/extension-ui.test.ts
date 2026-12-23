import { expect, test } from 'bun:test';
import { lucideIconOf } from './extension-ui.ts';

const alert = { draws: 'alert' };
const lucide = { icons: { CircleExclamationPoint: alert }, CircleExclamationPoint: alert, CircleAlert: alert, Icon: { draws: 'any' } };

test('finds an icon by its name and by the one it had before Lucide renamed it', () => {
    expect(lucideIconOf(lucide, 'circle-exclamation-point')).toBe(alert);
    expect(lucideIconOf(lucide, 'circle-alert')).toBe(alert);
});

test('finds none for what is no icon', () => {
    for (const name of ['nothing', 'icon', '__proto__', 'constructor', '']) {
        expect(lucideIconOf(lucide, name)).toBeNull();
    }
});

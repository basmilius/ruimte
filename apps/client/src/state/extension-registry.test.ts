import { afterEach, describe, expect, test } from 'bun:test';
import { Package } from 'lucide-react';
import { contribute, useContributions, type PanelContribution } from '@/state/extension-registry';

function panel(label: string): PanelContribution {
    return {
        kind: 'extension:acme.builds/panel',
        icon: Package,
        minWidth: 240,
        toolbar: true,
        group: 'extensions',
        label: () => label,
        component: () => null
    };
}

describe('contribute', () => {
    afterEach(() => {
        useContributions.setState({ panels: [], settingsSections: [], sidebarCards: [] });
    });

    test('holds the built-ins first, then goes by extension and by the order each registered in, however they load', () => {
        const card = (id: string) => ({ id, title: id, component: () => null });
        const order = (): string[] => useContributions.getState().sidebarCards.map((entry) => entry.id);
        const acme = { id: 'acme.one', builtIn: false };
        const beta = { id: 'beta.two', builtIn: false };
        const builtIn = { id: 'ruimte.pets', builtIn: true };

        // The second finishes first, and the built-in last.
        contribute('sidebarCards', card('beta.two/a'), beta);

        const takeOut = ['z', 'a'].map((name) => contribute('sidebarCards', card(`acme.one/${name}`), acme));

        contribute('sidebarCards', card('ruimte.pets/a'), builtIn);
        contribute('sidebarCards', card('beta.two/0'), beta);

        const settled = ['ruimte.pets/a', 'acme.one/z', 'acme.one/a', 'beta.two/a', 'beta.two/0'];

        expect(order()).toEqual(settled);

        // The first one reloads.
        takeOut.forEach((remove) => remove());
        ['z', 'a'].forEach((name) => contribute('sidebarCards', card(`acme.one/${name}`), acme));

        expect(order()).toEqual(settled);
    });

    test('a reload replaces the contribution with the same id, and taking out the old one leaves its replacement', () => {
        const remove = contribute('panels', panel('First'));

        contribute('panels', panel('Second'));
        remove();

        expect(useContributions.getState().panels.map((entry) => entry.label())).toEqual(['Second']);
    });
});

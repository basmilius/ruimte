/*
 * The page of settings a person opens for an extension, drawn for a test: its own component, or its fields as plain inputs
 * that keep what they hold where Ruimte does. The client draws the same page in `extensions/SchemaSettings.tsx`.
 */
import { isTimeOfDay } from '@ruimte/contracts/extension-client';
import type * as PublicClient from '../../../../packages/extension/client';
import { chooseSetting, settingValue, useHost, type SettingsPage } from './test-client.ts';
import type { TestHost } from './test-host.ts';
import { react } from './test-react.ts';

type Of = 'settings' | 'projectSettings';
type Field = PublicClient.ExtensionSettingField;

interface Typed {
    target: { value: string };
}

/* Whether a field takes this, as the client holds it: a number in its range, a time that is one, one of its options. */
function takes(field: Field, value: PublicClient.SettingValue): boolean {
    switch (field.type) {
        case 'number':
            return typeof value === 'number' && Number.isFinite(value) && value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity);
        case 'time':
            return isTimeOfDay(value);
        default:
            return true;
    }
}

function control(host: TestHost, of: Of, field: Field): unknown {
    const { createElement } = react();
    const label = host.say(field.label);
    const value = settingValue(host, of, field.key);
    const choose = (next: PublicClient.SettingValue): void => {
        if (takes(field, next)) {
            chooseSetting(host, of, field.key, next);
        }
    };
    const onChange = ({ target }: Typed): void =>
        choose(field.type === 'number' ? (target.value.trim() === '' ? Number.NaN : Number(target.value)) : target.value);

    if (field.type === 'boolean') {
        return createElement('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': value === true,
            'aria-label': label,
            onClick: () => choose(value !== true)
        });
    }

    if (field.type === 'select') {
        return createElement(
            'select',
            { 'aria-label': label, value: String(value), onChange },
            field.options.map((option) => createElement('option', { key: option.value, value: option.value }, host.say(option.label)))
        );
    }

    return createElement('input', { type: field.type, 'aria-label': label, value: String(value), onChange });
}

function sections(host: TestHost, of: Of, { fields, groups = [] }: SettingsPage): unknown[] {
    const { createElement } = react();

    return (fields === undefined ? groups : [{ fields }]).map((group: PublicClient.SettingGroup<Field>, index) =>
        createElement(
            'section',
            { key: index },
            group.title === undefined ? null : createElement('h3', null, host.say(group.title)),
            group.description === undefined ? null : createElement('p', null, host.say(group.description)),
            group.fields.map((field) =>
                createElement(
                    'div',
                    { key: field.key },
                    createElement('span', null, host.say(field.label)),
                    field.description === undefined ? null : createElement('p', null, host.say(field.description)),
                    control(host, of, field)
                )
            )
        )
    );
}

/* What draws the page of this extension, or its sections in the settings of the project in front. */
export function settingsPage(host: TestHost, of: Of): object {
    const pages = host.definitions.filter(({ kind }) => kind === of).map(({ definition }) => definition as unknown as SettingsPage);

    if (pages.length === 0) {
        throw new Error(`The extension defined no ${of === 'settings' ? 'settings' : 'project settings'}`);
    }

    if (of === 'projectSettings') {
        return function ProjectSettings(): unknown {
            const { createElement } = react();

            useHost(host);

            return pages.map((page) =>
                createElement(
                    'section',
                    { key: page.id },
                    createElement('h2', null, host.say(page.title ?? host.name)),
                    page.description === undefined ? null : createElement('p', null, host.say(page.description)),
                    sections(host, of, page)
                )
            );
        };
    }

    const page = pages.at(-1)!;

    if (page.component !== undefined) {
        return page;
    }

    // Loaded once each, as Ruimte does, since a component that suspends on a new promise each time never draws.
    const loaded = new Map<string, Promise<{ default: unknown }>>();

    return function ExtensionSettings(): unknown {
        const { createElement, use, useState } = react();
        const [picked, setPicked] = useState<string | undefined>(page.tabs?.[0]?.id);

        useHost(host);

        const tab = page.tabs?.find((each) => each.id === picked);

        if (tab === undefined) {
            return sections(host, of, page);
        }

        let body: unknown;

        if (tab.component === undefined) {
            body = sections(host, of, tab);
        } else {
            const component = loaded.get(tab.id!) ?? (tab.component() as Promise<{ default: unknown }>);

            loaded.set(tab.id!, component);
            body = createElement(use(component).default);
        }

        return [
            createElement(
                'div',
                { key: 'tabs', role: 'tablist' },
                page.tabs!.map((each) =>
                    createElement(
                        'button',
                        { key: each.id, type: 'button', role: 'tab', 'aria-selected': each === tab, onClick: () => setPicked(each.id) },
                        host.say(each.label ?? '')
                    )
                )
            ),
            createElement('div', { key: `body-${tab.id}`, role: 'tabpanel' }, body)
        ];
    };
}

import { EXTENSION_UI_NAMES } from './extension-vocabularies.generated.ts';

type Props = Record<string, unknown>;

/* What hands an extension the components: React of the page they draw in, those of ADE CORE and the icon a name stands for. */
export interface ExtensionUiSource {
    createElement: (type: unknown, props: Props) => unknown;
    components: Readonly<Record<string, unknown>>;
    iconOf: (name: string) => unknown;
}

/*
 * The icon of Lucide an extension names, such as `git-branch`, or null for a name it does not have. Lucide renames icons and
 * exports the old name beside `icons`, so a pack made with one keeps its icon after Ruimte moves to a newer Lucide.
 */
export function lucideIconOf<LucideIcon>(lucide: { readonly icons: Readonly<Record<string, LucideIcon>> }, name: string): LucideIcon | null {
    const key = name
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');

    // Only a name of its own: `__proto__` would hand the prototype to React as a component.
    if (Object.hasOwn(lucide.icons, key)) {
        return lucide.icons[key] ?? null;
    }

    // The module exports more than icons, such as `Icon`, which draws nothing by itself.
    const renamed: unknown = Object.hasOwn(lucide, key) ? (lucide as unknown as Readonly<Record<string, unknown>>)[key] : undefined;

    return Object.values(lucide.icons).find((icon) => icon === renamed) ?? null;
}

/* The props of a component that ADE CORE takes as a component of lucide-react. */
const ICON_PROPS: Readonly<Record<string, readonly string[]>> = {
    Banner: ['icon'],
    EmptyState: ['icon'],
    Icon: ['icon'],
    IconButton: ['icon'],
    Input: ['icon'],
    PromptDialog: ['titleIcon', 'confirmIcon'],
    SettingsSection: ['icon']
};

/* What ADE CORE draws in front of the words of a `Pill` and of an option at the size it draws its own. */
const PILL_ICON_SIZE = 12;
const OPTION_ICON_SIZE = 14;

/*
 * The components of `@ruimte/extension/ui`: those of ADE CORE, where every icon may also be the name of one of Lucide. The
 * client and the test host both build theirs here, so a test draws what Ruimte draws.
 */
export function extensionUiOf({ createElement, components, iconOf }: ExtensionUiSource): Record<string, unknown> {
    const glyph = (icon: unknown): unknown => (typeof icon === 'string' ? iconOf(icon) : icon);
    // Where ADE CORE takes an element, a component of the author's own is drawn like a name. An element is an object that has props.
    const drawn = (icon: unknown, size: number): unknown => {
        const element = icon === undefined || icon === null || (typeof icon === 'object' && 'props' in icon);

        return element ? icon : createElement(components.Icon, { icon: glyph(icon), size });
    };
    const optionOf = (item: Props): Props => ({
        ...item,
        ...(Array.isArray(item.items) ? { items: (item.items as Props[]).map(optionOf) } : {}),
        ...(item.icon === undefined ? {} : { icon: drawn(item.icon, OPTION_ICON_SIZE) }),
        ...(item.action === undefined ? {} : { action: { ...(item.action as Props), icon: glyph((item.action as Props).icon) } })
    });
    const propsOf = (name: string): ((props: Props) => Props) | null => {
        const iconProps = ICON_PROPS[name];

        if (iconProps !== undefined) {
            return (props) => ({ ...props, ...Object.fromEntries(iconProps.filter((prop) => prop in props).map((prop) => [prop, glyph(props[prop])])) });
        }

        if (name === 'Pill') {
            return (props) => ({ ...props, icon: drawn(props.icon, PILL_ICON_SIZE) });
        }

        return name === 'Select' ? (props) => ({ ...props, items: (props.items as Props[]).map(optionOf) }) : null;
    };

    return Object.fromEntries(
        EXTENSION_UI_NAMES.map((name) => {
            const component = components[name];
            const read = propsOf(name);

            if (read === null) {
                return [name, component];
            }

            const Named = (props: Props) => createElement(component, read(props));

            return [name, Object.assign(Named, { displayName: name })];
        })
    );
}

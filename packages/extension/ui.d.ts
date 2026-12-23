/*
 * The components of Ruimte that API 1 promises. Optional: any other React library works too. A component Ruimte has and
 * this list does not is no part of the API, and an extension cannot import it from here.
 */
import type { IconProps as AdecoreIconProps, TooltipProps as AdecoreTooltipProps, Shortcut } from '@adecore/ui';
import type { ComponentClass, ComponentProps, ComponentType, ReactElement, ReactNode, Ref } from 'react';

/**
 * An icon: the name of one of Lucide in kebab-case, such as `'refresh-cw'` (https://lucide.dev/icons), or a component that
 * draws one of your own. A name needs no icon package in your pack. Ruimte draws a box for a name Lucide does not have, and
 * the test host fails on it.
 */
export type IconSource = string | AdecoreIconProps['icon'];

/** The element a component draws in place of its own, such as `render={<button type="button" />}` for a row a person clicks. */
export type RenderElement = ReactElement<Record<string, unknown>>;

/** What a `Banner` tells: a decision to make, a failure, something that succeeded, or something that happened. */
export type BannerTone = 'attention' | 'error' | 'positive' | 'neutral';

export interface BannerProps {
    /** At the first line of the message, in the color of the tone. */
    icon: IconSource;
    tone: BannerTone;
    message: ReactNode;
    /** The buttons that answer the message, at the end of the line. */
    children?: ReactNode;
    /**
     * `inline` stands where you draw it, which a panel or a node wants. `overlay`, the default, floats at the top of the
     * nearest positioned element, over what is there.
     */
    placement?: 'overlay' | 'inline';
    className?: string;
    ref?: Ref<HTMLDivElement>;
}

/** One line that waits for a person or tells what went wrong, at the place it is about. */
export function Banner(props: BannerProps): ReactElement;

/**
 * How much weight a button has. `primary` is the one step a place is for, `secondary` a step beside it, and `ghost`, the
 * default, draws no ground until the pointer is on it. `danger` destroys something, `danger-outline` only forgets it,
 * `positive` accepts, and `inverse` is dark on light and light on dark.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-outline' | 'positive' | 'inverse';
/** The height: `xs` is 24 pixels, `sm` 28 and `md`, the default, 32. */
export type ButtonSize = 'xs' | 'sm' | 'md';
/** `pill` is 36 pixels tall and fully rounded, and ignores the size. */
export type ButtonShape = 'default' | 'pill';

export interface ButtonProps extends ComponentProps<'button'> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    shape?: ButtonShape;
    /** Makes it a link that looks like a button, and opens the address outside Ruimte. */
    href?: string;
}

/** A button with a word in it. For an icon alone, use `IconButton`. Takes every attribute of a `button`; `type` is `button`. */
export function Button(props: ButtonProps): ReactElement;

export interface CheckboxProps {
    checked: boolean;
    onCheckedChange(checked: boolean): void;
    /** What a screen reader says. The words beside the box are yours to draw. */
    label: string;
    /** Some of what the box stands for is picked and some is not, as on a box that picks every row of a list. */
    indeterminate?: boolean;
    disabled?: boolean;
    className?: string;
    ref?: Ref<HTMLButtonElement>;
}

/** Picks an item out of a list, or an option that waits for a button to save it. For something that works at once, use `Switch`. */
export function Checkbox(props: CheckboxProps): ReactElement;

export interface EmptyStateProps {
    /** Drawn 20 pixels large above the text, or an element of your own that takes a `size`. */
    icon?: IconSource | ReactElement<{ size?: number }>;
    /** A drawing in place of the icon. */
    scene?: ReactNode;
    /** Draws a spinner in place of the icon. */
    busy?: boolean;
    /** For an outcome, such as "All tests passed". A list with nothing in it needs none. */
    title?: ReactNode;
    /** One sentence: what is missing, and what puts something there. */
    children: ReactNode;
    /** One button that does so. */
    action?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
}

/** What stands in a place that has nothing to show yet, centered across it. Give it the height of the place with `className` to center it down too. */
export function EmptyState(props: EmptyStateProps): ReactElement;

export interface ErrorBoundaryProps {
    /** The first line of what it shows, such as "Could not draw the chart". */
    label: string;
    /** Draws the children again once one of these changes. */
    resetKeys?: readonly unknown[];
    /** Drops the icon and the space around it, for a small place. */
    compact?: boolean;
    /** Adds a button that reloads the window. */
    reload?: boolean;
    /** Takes the place of `absolute inset-0`, which covers the nearest positioned element. */
    className?: string;
    /** Data attributes on what it shows once the children failed. */
    fallbackData?: Readonly<Record<`data-${string}`, string>>;
    children: ReactNode;
}

/**
 * Shows an error with a button to try again where its children threw, and keeps what is around it. Ruimte puts one around
 * every surface of an extension; one of your own keeps the rest of a surface up while a part of it fails.
 */
export const ErrorBoundary: ComponentClass<ErrorBoundaryProps>;

export interface FieldProps {
    label?: ReactNode;
    /** A line under the control that says what it takes. */
    hint?: ReactNode;
    /** A line under the control that says what is wrong, and marks the control invalid. Null or empty shows nothing. */
    error?: ReactNode;
    /** For more than one control: the label then names the group rather than pointing at a control. */
    group?: boolean;
    /** `horizontal` puts the label beside the control, in a column of 112 pixels, so the fields of a form line up. */
    orientation?: 'vertical' | 'horizontal';
    className?: string;
    ref?: Ref<HTMLDivElement>;
    /** An `Input` or a `TextArea` connects to the label and to the lines under it by itself. */
    children: ReactNode;
}

/** A control of a form with its label, a hint and an error. */
export function Field(props: FieldProps): ReactElement;

export type FieldHintProps = ComponentProps<'p'> & { render?: RenderElement };

/** The line of a hint outside a `Field`, such as under a list. In a `Field`, pass `hint`. */
export function FieldHint(props: FieldHintProps): ReactElement;

export type FormErrorProps = ComponentProps<'p'> & { render?: RenderElement };

/** What went wrong with a whole form, read out by a screen reader as it appears. For one control, pass `error` to its `Field`. */
export function FormError(props: FormErrorProps): ReactElement;

export interface IconProps {
    icon: IconSource;
    /** In pixels, 16 by default. Beside small text, 12 or 14. */
    size?: number;
    className?: string;
    ref?: Ref<SVGSVGElement>;
}

/** An icon in the color of the text around it. A screen reader skips it, so the name goes on the button or the words beside it. */
export function Icon(props: IconProps): ReactElement;

/** The square: `md`, the default, is 32 pixels, `sm` 28, `xs` 24 and `2xs` 20. The icon inside follows. */
export type IconButtonSize = 'md' | 'sm' | 'xs' | '2xs';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
    /** Left out for a button that draws something else, handed in as children. */
    icon?: IconSource;
    /** What a screen reader says, and the tooltip unless `tooltip` says otherwise. */
    label: string;
    /** A tooltip that says more than the name, such as why the button is disabled, or `false` for none. */
    tooltip?: ReactNode | false;
    /** The shortcut the tooltip shows, or a few words about a key. It binds nothing. */
    kbd?: Shortcut | string;
    tooltipSide?: TooltipSide;
    size?: IconButtonSize;
    /** Draws it as pressed. For a real toggle, set `aria-pressed` instead. */
    active?: boolean;
    /** Draws a spinner in place of the icon. */
    busy?: boolean;
    iconClassName?: string;
    /** Drawn after the icon, such as a count. */
    children?: ReactNode;
    render?: RenderElement;
}

/** A square button with an icon alone and a tooltip that names it. Takes every other attribute of a `button`. */
export function IconButton(props: IconButtonProps): ReactElement;

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
    /** `md`, the default, is 32 pixels tall and `sm` 28. */
    size?: 'md' | 'sm';
    /** Draws the text in the font of code. */
    mono?: boolean;
    /** At the start of the field. `className` then goes to the box around both. */
    icon?: IconSource;
    /** At the end of the field, such as a button that clears it. `className` then goes to the box around both. */
    end?: ReactNode;
    /** `bare` draws no border and no ground, for a field inside a row or a card that draws them. */
    variant?: 'field' | 'bare';
}

/** A line of text a person types. Takes every other attribute of an `input`. */
export function Input(props: InputProps): ReactElement;

export interface LazyBoundaryProps {
    /** Drawn while a component inside still loads. Nothing by default. */
    readonly fallback?: ReactNode;
    readonly children?: ReactNode;
}

/** A `Suspense` around a component of `lazyNamed`, which shows it as soon as its code is in. */
export function LazyBoundary(props: LazyBoundaryProps): ReactElement;

/**
 * A component whose code loads the first time it is drawn, by the name its module exports it under:
 * `lazyNamed(() => import('./Chart'), 'Chart')`. Ruimte already loads each surface you define this way, so use it for a
 * heavy part of one. `prefetch: false` keeps Ruimte from loading it early, once the window has nothing else to do.
 */
export function lazyNamed<Module extends Record<Name, ComponentType<any>>, Name extends keyof Module>(
    load: () => Promise<Module>,
    name: Name,
    options?: { readonly prefetch?: boolean }
): ComponentType<ComponentProps<Module[Name]>> & { readonly preload: () => Promise<void> };

export type ListRowProps = ComponentProps<'div'> & {
    /**
     * `flat` is a row of a table: 28 pixels tall, square and without padding, so give it `px-3` of your own. `inset` is a row a
     * person finds their way through, as in the sidebar: 32 pixels tall, rounded, with 8 pixels of padding. `stacked` holds
     * several lines under each other, as tall as they are.
     */
    variant: 'flat' | 'inset' | 'stacked';
    /** `true` draws the row as the one that is picked, and `false` gives it a hover. Left out, the row has neither. */
    selected?: boolean;
    /** How deep the row is nested: each step adds 24 pixels at the start. */
    indent?: number;
    /** What the row is, such as `<button type="button" />`. A `div` by default. */
    render?: RenderElement;
};

/** A row of a list, in the height and shape Ruimte gives its own. */
export function ListRow(props: ListRowProps): ReactElement;

export interface PillProps {
    /** In front of the words, 12 pixels large, or an element of your own. */
    icon?: IconSource | ReactElement;
    children: ReactNode;
    /** `muted` by default. `raised` stands out more, and `idle`, `needsYou` and `error` take the color of that state of an agent. */
    tone?: 'muted' | 'raised' | 'idle' | 'needsYou' | 'error' | 'accent';
    /** `tag` is tighter and bolder, for the end of a line of text. */
    shape?: 'pill' | 'tag';
    /** `md`, the default, is 24 pixels tall and `sm` 20. */
    size?: 'md' | 'sm';
    mono?: boolean;
    /** Makes the pill a button. */
    onClick?: () => void;
    /** Makes that button a toggle, and says whether it is on. */
    pressed?: boolean;
    disabled?: boolean;
    className?: string;
    ref?: Ref<HTMLElement>;
}

/** A word or a number about what it stands beside, such as a state, a version or a count. */
export function Pill(props: PillProps): ReactElement;

export interface PromptDialogProps {
    open: boolean;
    title: string;
    titleIcon?: IconSource;
    description?: ReactNode;
    /** The line a person fills in. Without it the dialog only asks for a yes. */
    field?: {
        /** Above the field. Without one, name it for a screen reader with `ariaLabel`. */
        label?: string;
        ariaLabel?: string;
        initial?: string;
        placeholder?: string;
        mono?: boolean;
        maxLength?: number;
    };
    /** A second, taller field under it. */
    area?: { label: string; initial?: string; placeholder?: string };
    confirmLabel: string;
    /** What the button says while `onConfirm` runs. */
    confirmBusyLabel?: string;
    confirmIcon?: IconSource;
    /** Draws the button as one that destroys something. */
    danger?: boolean;
    /** Holds the buttons while something you run elsewhere is busy. The dialog does so itself for a promise of `onConfirm`. */
    busy?: boolean;
    /** Lets a person confirm with the field empty. */
    allowEmpty?: boolean;
    confirmDisabled?: boolean;
    /** A second answer, between Cancel and the one that confirms. */
    secondary?: { label: string; onClick(): void };
    /** For a dialog over another dialog. */
    nested?: boolean;
    /** Between the description and the buttons. */
    children?: ReactNode;
    /** Told what a person typed, without the spaces around it. A rejection stays in the dialog as the reason, and keeps it open. */
    onConfirm(value: string, body: string): void | Promise<unknown>;
    /** The reason shown for a rejection that carries no message. */
    fallbackMessage?: string;
    /** Told `false` when a person cancels. The dialog never closes itself, so set `open` to false after `onConfirm` too. */
    onOpenChange(open: boolean): void;
    className?: string;
    ref?: Ref<HTMLDivElement>;
}

/** A dialog that asks one thing. To ask outside a component, use `host.confirm` or `host.prompt`. */
export function PromptDialog(props: PromptDialogProps): ReactElement;

export type ScrollAreaProps = Omit<ComponentProps<'div'>, 'className' | 'ref'> & {
    /** The directions the content scrolls in, `y` by default. The other one is cut off. */
    axis?: 'y' | 'x' | 'both';
    /** On the outer box, which needs a height of its own, such as `h-full` or `min-h-0 flex-1`. */
    className?: string;
    ref?: Ref<HTMLDivElement>;
    /** The element that scrolls, to read or set how far. */
    viewportRef?: Ref<HTMLElement>;
    /** On the content, for its padding and layout. */
    viewportClassName?: string;
    /** Pixels at the bottom that something lies over, such as an input. The bars end above it. */
    coveredBottom?: number;
    render?: RenderElement;
};

/** A box that scrolls under the thin bars of Ruimte. */
export function ScrollArea(props: ScrollAreaProps): ReactElement;

/** A button beside an option that acts on it without picking it, so the list stays open, such as one that plays a sound. */
export interface SelectItemAction {
    icon: IconSource;
    label: string;
    run(): void;
}

export interface SelectItem<T extends string> {
    value: T;
    label: string;
    /** A second line that says what the option does. */
    description?: string;
    /** In front of the label, 14 pixels large, or an element of your own. */
    icon?: IconSource | ReactElement;
    disabled?: boolean;
    action?: SelectItemAction;
    /** Draws a line under the option, for one that stands apart, such as "None". */
    separatorAfter?: boolean;
}

export interface SelectGroup<T extends string> {
    label: string;
    items: SelectItem<T>[];
}

export interface SelectProps<T extends string> {
    /** The option that is picked, or null for none. */
    value: T | null;
    onValueChange(value: NoInfer<T>): void;
    /** The options, or groups of them with a label each. */
    items: SelectItem<T>[] | SelectGroup<T>[];
    /** What a screen reader says. The words beside the select are yours to draw. */
    label: string;
    /** What it shows while nothing is picked. */
    placeholder?: string;
    /** `md`, the default, is 32 pixels tall and `sm` 28. */
    size?: 'sm' | 'md';
    /** `ghost` draws no border, for a toolbar. */
    variant?: 'outlined' | 'ghost';
    disabled?: boolean;
    /** The side of the select its list lines up with. */
    align?: 'start' | 'end';
    /** `false` widens the select for a long value rather than cutting it off. */
    truncateValue?: boolean;
    /** A field that searches the options: always with `true`, or once there are at least that many. */
    searchable?: boolean | number;
    searchPlaceholder?: string;
    className?: string;
    ref?: Ref<HTMLButtonElement>;
}

/** One choice out of a list. The type of `value` follows from the options you hand it. */
export function Select<T extends string>(props: SelectProps<T>): ReactElement;

export interface SpinnerProps extends Omit<ComponentProps<'span'>, 'children'> {
    /** In pixels: 12, 14, 16 or 20. */
    size?: number;
    /** What runs, for a screen reader. Leave it out where the words beside it say so. */
    label?: string;
    /** `calm` moves slower, for work that runs for a long time in sight. */
    variant?: 'default' | 'calm';
}

/** Says that something runs. */
export function Spinner(props: SpinnerProps): ReactElement;

export interface SwitchProps {
    checked: boolean;
    onCheckedChange(checked: boolean): void;
    /** What a screen reader says. The words beside the switch are yours to draw. */
    label: string;
    disabled?: boolean;
    className?: string;
    ref?: Ref<HTMLButtonElement>;
}

/** Turns something on or off at once. For a choice that waits for a button to save it, use `Checkbox`. */
export function Switch(props: SwitchProps): ReactElement;

export interface TextAreaProps extends ComponentProps<'textarea'> {
    /** `sm` takes the smaller text of a small input. */
    size?: 'md' | 'sm';
    /** `vertical` lets a person drag it taller. */
    resize?: 'none' | 'vertical';
    mono?: boolean;
    /** `bare` draws no border and no ground, for a field inside a card that draws them. */
    variant?: 'field' | 'bare';
}

/** Several lines of text. At least 64 pixels tall; `rows` makes it taller. Takes every other attribute of a `textarea`. */
export function TextArea(props: TextAreaProps): ReactElement;

export type ThemeScopeProps = ComponentProps<'div'> & {
    theme: 'light' | 'dark';
    render?: RenderElement;
};

/** Draws everything inside it in one side of the theme, whatever the window is in, such as a preview of a page. */
export function ThemeScope(props: ThemeScopeProps): ReactElement;

export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipProps {
    label: ReactNode;
    /** Shows or hides it yourself. Left out, it follows the pointer and the keyboard. */
    open?: boolean;
    onOpenChange?(open: boolean): void;
    /** What it points at in place of `children`, for a tooltip you show yourself. */
    anchor?: AdecoreTooltipProps['anchor'];
    /** The shortcut it shows, or a few words about a key. It binds nothing. */
    kbd?: Shortcut | string;
    /** `top` by default. It moves to another side where there is no room. */
    side?: TooltipSide;
    /** Pixels between it and what it points at, 6 by default. */
    sideOffset?: number;
    /** Makes the label the name a screen reader says, for a child without words. */
    name?: boolean;
    disabled?: boolean;
    /** The one element it explains, which takes a `ref` and the attributes it is handed. */
    children?: ReactElement<Record<string, unknown>>;
}

/** A few words about an element, shown while the pointer or the keyboard is on it. An `IconButton` has one of its own. */
export function Tooltip(props: TooltipProps): ReactElement;

export interface SettingsRowProps {
    label: ReactNode;
    description?: ReactNode;
    /** At the end of the row, such as a `Switch` or a `Select`. Give it a `label` of its own. */
    control?: ReactNode;
    /** Under the label, at the whole width, for what is too wide to stand beside it. */
    children?: ReactNode;
    /** For a row that only shows something. */
    muted?: boolean;
    /** In front of the label, such as an `Icon`. */
    leading?: ReactNode;
    /** For a row that belongs to the one above it. */
    indent?: boolean;
    /** The id a result of the search in Settings leads to, for a section that hands its rows to that search. */
    searchId?: string;
    className?: string;
    ref?: Ref<HTMLDivElement>;
}

/** One setting: its name, what it does and the control that changes it. Goes in a `SettingsSection`. */
export function SettingsRow(props: SettingsRowProps): ReactElement;

export interface SettingsSectionProps {
    /** Above the card. Without one the card stands alone. */
    title?: string;
    description?: ReactNode;
    icon?: IconSource;
    /** On the line of the title, after the action. */
    tag?: ReactNode;
    /** On the line of the title, such as a button that adds a row. */
    action?: ReactNode;
    /** A note under the card. */
    footer?: ReactNode;
    children: ReactNode;
    className?: string;
    ref?: Ref<HTMLElement>;
}

/** A card of `SettingsRow`s with a title, as the pages of Settings draw them. */
export function SettingsSection(props: SettingsSectionProps): ReactElement;

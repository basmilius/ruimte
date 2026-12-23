import {
    Banner as AdecoreBanner,
    Button as AdecoreButton,
    Checkbox as AdecoreCheckbox,
    EmptyState as AdecoreEmptyState,
    ErrorBoundary as AdecoreErrorBoundary,
    Field as AdecoreField,
    FieldHint as AdecoreFieldHint,
    FormError as AdecoreFormError,
    Icon as AdecoreIcon,
    IconButton as AdecoreIconButton,
    Input as AdecoreInput,
    LazyBoundary as AdecoreLazyBoundary,
    ListRow as AdecoreListRow,
    Pill as AdecorePill,
    PromptDialog as AdecorePromptDialog,
    ScrollArea as AdecoreScrollArea,
    Select as AdecoreSelect,
    Spinner as AdecoreSpinner,
    Switch as AdecoreSwitch,
    TextArea as AdecoreTextArea,
    ThemeScope as AdecoreThemeScope,
    Tooltip as AdecoreTooltip,
    lazyNamed as adecoreLazyNamed
} from '@adecore/ui';
import { SettingsRow as AdecoreSettingsRow, SettingsSection as AdecoreSettingsSection } from '@adecore/ui/settings';
import { extensionUiOf } from '@ruimte/contracts';
import { createElement, type ElementType } from 'react';
import type * as PublicUi from '../../../../../packages/extension/ui';
import { namedIcon } from './named-icon';

type Ui = typeof PublicUi;

/* The components of ADE CORE that take their icons as a component, or as an element, where `ui.d.ts` also takes a name. */
type WithIcons = 'Banner' | 'EmptyState' | 'Icon' | 'IconButton' | 'Input' | 'Pill' | 'PromptDialog' | 'Select' | 'SettingsSection';

const plain = {
    Button: AdecoreButton,
    Checkbox: AdecoreCheckbox,
    ErrorBoundary: AdecoreErrorBoundary,
    Field: AdecoreField,
    FieldHint: AdecoreFieldHint,
    FormError: AdecoreFormError,
    LazyBoundary: AdecoreLazyBoundary,
    lazyNamed: adecoreLazyNamed,
    ListRow: AdecoreListRow,
    ScrollArea: AdecoreScrollArea,
    SettingsRow: AdecoreSettingsRow,
    Spinner: AdecoreSpinner,
    Switch: AdecoreSwitch,
    TextArea: AdecoreTextArea,
    ThemeScope: AdecoreThemeScope,
    Tooltip: AdecoreTooltip
} satisfies Omit<Ui, WithIcons>;

const withIcons = {
    Banner: AdecoreBanner,
    EmptyState: AdecoreEmptyState,
    Icon: AdecoreIcon,
    IconButton: AdecoreIconButton,
    Input: AdecoreInput,
    Pill: AdecorePill,
    PromptDialog: AdecorePromptDialog,
    Select: AdecoreSelect,
    SettingsSection: AdecoreSettingsSection
} satisfies Record<WithIcons, unknown>;

/*
 * `@ruimte/extension/ui` as the client hands it to an extension: the components of ADE CORE that `ui.d.ts` promises, with
 * the rows and sections of a settings page, where an icon may be the name of one of Lucide.
 */
export const {
    Banner,
    Button,
    Checkbox,
    EmptyState,
    ErrorBoundary,
    Field,
    FieldHint,
    FormError,
    Icon,
    IconButton,
    Input,
    LazyBoundary,
    lazyNamed,
    ListRow,
    Pill,
    PromptDialog,
    ScrollArea,
    Select,
    SettingsRow,
    SettingsSection,
    Spinner,
    Switch,
    TextArea,
    ThemeScope,
    Tooltip
} = extensionUiOf({
    createElement: (type, props) => createElement(type as ElementType, props),
    components: { ...plain, ...withIcons },
    iconOf: namedIcon
}) as unknown as Ui;

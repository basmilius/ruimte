// Generated from packages/extension/client.d.ts and ui.d.ts by packages/contracts/scripts/generate-extension-vocabularies.ts. Do not edit.

/* Why a call of an extension came back without its answer, the `ExtensionErrorCode` of `@ruimte/extension`. */
export const EXTENSION_ERROR_CODES = [
    'permission-denied',
    'no-project',
    'no-canvas',
    'not-found',
    'outside-project',
    'refused',
    'changed',
    'limit',
    'timeout',
    'unavailable',
    'unsupported',
    'cancelled',
    'failed'
] as const;

/* Every place an extension may put an action, a menu or a widget: the `SlotName` of `@ruimte/extension/client`. */
export const EXTENSION_SLOT_NAMES = [
    'selectionBar',
    'nodeHeader',
    'nodeMenu',
    'canvasMenu',
    'lineMenu',
    'viewToolbar',
    'viewMenu',
    'panelHeader',
    'commandPalette',
    'projectMenu',
    'sidebarFooter',
    'editorStatusBar',
    'sidebarRow',
    'tabMenu',
    'emptyCanvas',
    'startScreen',
    'projectBanner',
    'threadHeader',
    'emptyThread',
    'toolActions',
    'fileRowBadge',
    'fileBreadcrumb',
    'terminalMenu',
    'browserMenu',
    'textMenu',
    'noteToolbar',
    'routineMenu',
    'composer',
    'messageActions',
    'fileMenu',
    'editorToolbar',
    'editorMenu',
    'diffToolbar',
    'terminalToolbar',
    'browserToolbar',
    'viewAccessory'
] as const;

/* What `@ruimte/extension/ui` hands an extension, which a host answers with those of ADE CORE and nothing more. */
export const EXTENSION_UI_NAMES = [
    'Banner',
    'Button',
    'ErrorBoundary',
    'Field',
    'FieldHint',
    'FormError',
    'Icon',
    'IconButton',
    'Input',
    'LazyBoundary',
    'lazyNamed',
    'ListRow',
    'Pill',
    'PromptDialog',
    'ScrollArea',
    'Select',
    'Spinner',
    'Switch',
    'TextArea',
    'Tooltip',
    'SettingsRow',
    'SettingsSection'
] as const;

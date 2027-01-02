export type ComputerVerb = 'look' | 'apps' | 'open' | 'click' | 'type' | 'key' | 'setValue' | 'scroll' | 'drag' | 'menu' | 'read' | 'wait' | 'fill';

/* What each tool does, without `computer_act`, whose input says it. */
export const TOOL_VERBS: Readonly<Record<string, ComputerVerb>> = {
    computer_state: 'look',
    computer_apps: 'apps',
    computer_open: 'open',
    computer_menu: 'menu',
    computer_read: 'read',
    computer_wait: 'wait',
    computer_sequence: 'fill'
};

export function takesComputerTool(tool: string): boolean {
    return tool === 'computer_act' || Object.hasOwn(TOOL_VERBS, tool);
}

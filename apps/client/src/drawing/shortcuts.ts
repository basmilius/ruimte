import { shortcut } from '@adecore/ui';
import type { DrawingTool } from '@/state/drawing';

/* The shortcuts `use-drawing-keys.ts` binds, apart from the handler so the dock and the Keyboard pane print them. */
export const DRAWING_SHORTCUTS = {
    undo: shortcut('Mod+Z'),
    redo: shortcut('Mod+Shift+Z'),
    selectAll: shortcut('Mod+A'),
    duplicate: shortcut('Mod+D'),
    lock: shortcut('Mod+Shift+L'),
    copy: shortcut('Mod+C'),
    cut: shortcut('Mod+X'),
    paste: shortcut('Mod+V'),
    bringToFront: shortcut('Mod+]'),
    sendToBack: shortcut('Mod+['),
    zoomReset: shortcut('Mod+0'),
    fitAll: shortcut('Shift+1'),
    zoomSelection: shortcut('Shift+2')
} as const;

/* The letter that picks each tool. It is a key on the keyboard and not a word, so it stays out of the translations. */
export const DRAWING_TOOL_KEYS: Record<DrawingTool, string> = {
    select: 'V',
    hand: 'H',
    rect: 'R',
    diamond: 'D',
    ellipse: 'O',
    arrow: 'A',
    line: 'L',
    freehand: 'P',
    text: 'T',
    note: 'N',
    eraser: 'E'
};

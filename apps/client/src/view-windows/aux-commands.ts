import { CANVAS_COMMANDS } from '@/canvas/command-table';
import { CANVAS_GENERATED } from '@/canvas/generated-commands';
import { CAPTURE_COMMANDS } from '@/capture/command-table';
import { CHAT_COMMANDS } from '@/chat/command-table';
import { CHAT_GENERATED } from '@/chat/generated-commands';
import type { CommandRelay } from '@/commands/behavior';
import { generatedOf } from '@/commands/generated';
import { GRID_COMMANDS } from '@/commands/grid-command-table';
import { isCommandId } from '@/commands/registry';
import { DIAGRAM_COMMANDS } from '@/diagram/command-table';
import { DICTATION_COMMANDS } from '@/dictation/command-table';
import { DRAWING_COMMANDS } from '@/drawing/command-table';
import { FIND_COMMANDS } from '@/find/command-table';
import { LANGUAGE_AND_EDITOR_COMMANDS } from '@/language/command-specs';
import { TERMINAL_COMMANDS } from '@/terminal/command-table';
import { VIEW_WINDOW_COMMANDS } from './command-table';
import { runInMainWindow } from './windows';

/* A new chat opens the Chats project, and an auxiliary window never leaves its own. */
const { 'chat-new': _newChat, ...CHAT_COMMANDS_HERE } = CHAT_COMMANDS;

/*
 * An auxiliary window runs the commands about its grid and about what stands in a cell, which the other
 * window would run on the view it has in front itself. Every other command is about the project, whose
 * lists, panels and settings only the window that has it draws.
 */
const HERE = new Set<string>([
    ...[
        GRID_COMMANDS,
        CANVAS_COMMANDS,
        CHAT_COMMANDS_HERE,
        TERMINAL_COMMANDS,
        LANGUAGE_AND_EDITOR_COMMANDS,
        DRAWING_COMMANDS,
        DIAGRAM_COMMANDS,
        FIND_COMMANDS,
        DICTATION_COMMANDS,
        // A window records itself, so its keys start and stop its own recording.
        CAPTURE_COMMANDS,
        VIEW_WINDOW_COMMANDS
    ].flatMap((table) => Object.keys(table)),
    'view-put-on-canvas',
    'view-demote',
    'view-reveal',
    'view-share',
    'flag-toggle',
    'view-settings',
    'view-delete',
    'view-duplicate',
    'view-open-in-chat',
    'view-open-in-terminal',
    'prompts',
    'palette',
    'fullscreen',
    'theme',
    'window-new',
    'find-in-files',
    'open-file-at-line'
]);

/* The rows made per view a node moves to, per layout and per project a chat moves to, which act on what stands in a cell here. */
const GENERATED_HERE = new Set([...CANVAS_GENERATED, ...CHAT_GENERATED]);

/*
 * About the frame of the window that has the project, so they do nothing when given from another window. Voice
 * is among them: its overlay stands there, and its key is held down to talk, which no relay carries.
 */
const DROPPED = new Set(['sidebar', 'panel-toggle', 'window-move', 'project-tab-move-left', 'project-tab-move-right', 'voice-control']);

export const AUX_COMMAND_RELAY: CommandRelay = {
    placeOf(id) {
        if (DROPPED.has(id)) {
            return 'dropped';
        }

        if (isCommandId(id)) {
            return HERE.has(id) ? 'here' : 'relayed';
        }

        // Any other generated row (an agent, a launch) starts something in the project. Any other id is the palette's own.
        const kind = generatedOf(id);

        return kind === undefined || GENERATED_HERE.has(kind) ? 'here' : 'relayed';
    },
    relay: runInMainWindow
};

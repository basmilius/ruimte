import { Camera, Square, Video } from 'lucide-react';
import { type CommandSpec } from '@/commands/types';

/*
 * Screenshot or recording opens the picker on the kind last chosen, Take screenshot always on a screenshot.
 * While a recording runs the first one's key stops it, so one key starts and ends a clip. The rows sit in the View menu, so a page that holds the keyboard still has them.
 */
export const CAPTURE_COMMANDS = {
    'capture-record': {
        key: 'captureRecord',
        icon: Video,
        binds: 'workspace',
        palette: true,
        menu: { menu: 'view', group: 'capture', order: 10, when: (context) => context.capture.video, enabled: (context) => !context.capture.recording }
    },
    'capture-screenshot': {
        key: 'captureScreenshot',
        icon: Camera,
        binds: 'workspace',
        palette: true,
        menu: { menu: 'view', group: 'capture', order: 20, when: (context) => context.capture.screenshot }
    },
    'capture-stop': {
        key: 'captureStop',
        icon: Square,
        keyOf: 'capture-record',
        palette: true,
        menu: { menu: 'view', group: 'capture', order: 30, when: (context) => context.capture.video, enabled: (context) => context.capture.recording }
    }
} satisfies Record<string, CommandSpec>;

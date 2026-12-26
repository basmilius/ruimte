import { Folder } from 'lucide-react';
import { askToMoveChat } from '@/chat/leaving-chat';
import { CHAT_MOVE_PREFIX } from '@/chat/menu-extras';
import type { GeneratedCommands } from '@/commands/generated';

/* The menu's rows that move the chat in front to one project each, kept apart so the start screen's chunk holds no command of a workspace. */
export const CHAT_GENERATED: readonly GeneratedCommands[] = [
    {
        prefix: CHAT_MOVE_PREFIX,
        usage: 'chatMoveProject',
        icon: Folder,
        run: (projectId) => askToMoveChat('pick', projectId)
    }
];

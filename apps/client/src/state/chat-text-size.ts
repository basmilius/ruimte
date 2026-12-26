import { create } from 'zustand';
import { dropEndpoint } from '@/state/keys';

export type ChatTextSize = 0 | 1 | 2 | 3;

export const DEFAULT_CHAT_TEXT_SIZE: ChatTextSize = 1;
const LARGEST_CHAT_TEXT_SIZE: ChatTextSize = 3;

interface ChatTextSizes {
    byKey: Record<string, ChatTextSize>;
    step(key: string, direction: -1 | 1): void;
    reset(key: string): void;
    forgetMachine(endpointId: string): void;
}

export function canStepChatTextSize(size: number, direction: -1 | 1): boolean {
    return direction === 1 ? size < LARGEST_CHAT_TEXT_SIZE : size > 0;
}

/* A reading preference of this window, kept across view changes and never written into a project. */
export const useChatTextSizes = create<ChatTextSizes>((set) => ({
    byKey: {},
    step(key, direction) {
        set((state) => {
            const current = state.byKey[key] ?? DEFAULT_CHAT_TEXT_SIZE;

            if (!canStepChatTextSize(current, direction)) {
                return state;
            }

            const next = (current + direction) as ChatTextSize;
            const byKey = { ...state.byKey };

            if (next === DEFAULT_CHAT_TEXT_SIZE) {
                delete byKey[key];
            } else {
                byKey[key] = next;
            }

            return { byKey };
        });
    },
    reset(key) {
        set((state) => {
            if (state.byKey[key] === undefined) {
                return state;
            }

            const byKey = { ...state.byKey };
            delete byKey[key];

            return { byKey };
        });
    },
    forgetMachine(endpointId) {
        set((state) => ({ byKey: dropEndpoint(state.byKey, endpointId) }));
    }
}));

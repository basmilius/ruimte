import { useProvidersStore } from '@adecore/agents-react/state';
import i18next from 'i18next';
import { useEffect } from 'react';
import { subscribeRecording } from '@/capture/controls';
import { useAgentTrees } from '@/chat/agents/open-trees';
import { runMenuCommand } from '@/commands/run';
import { desktop } from '@/desktop/bridge';
import { subscribeFocusedLanguages } from '@/language/focused-language';
import { useLaunches } from '@/launches/state';
import { useNewChat } from '@/project/new-chat';
import { useProposals } from '@/proposals/proposals';
import { menuContext } from '@/shell/menu/context';
import { menuModel } from '@/shell/menu/model';
import { subscribeCameraHistories } from '@/state/camera-history';
import { subscribeCanvases } from '@/state/canvas';
import { useChatTextSizes } from '@/state/chat-text-size';
import { subscribeChatThreads } from '@/state/chats';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { useServers } from '@/state/server';
import { useSessions } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import { useSnoozes } from '@/state/snooze';
import { useUi } from '@/state/ui';
import { usePromptStacks } from '@/surface/canvas/prompt-stack';
import { subscribeFocusedEditors } from '@/surface/panels/focused-editor';
import { subscribeOverrides } from '@/surface/shortcut-overrides';
import { useWindow } from '@/workspace/window';

/* A chat streams word by word and a camera moves every frame; the menu only needs where things settled. */
const SETTLE_MS = 100;

export function useNativeMenu(): void {
    useEffect(() => {
        const bridge = desktop();
        const setMenu = bridge?.setMenu;
        if (!bridge || !setMenu) {
            return;
        }
        let sent = '';
        let timer: ReturnType<typeof setTimeout> | null = null;
        const send = (): void => {
            timer = null;
            const spec = menuModel(menuContext('desktop'));
            const text = JSON.stringify(spec);
            if (text !== sent) {
                sent = text;
                setMenu(spec);
            }
        };
        const schedule = (): void => {
            if (timer === null) {
                timer = setTimeout(send, SETTLE_MS);
            }
        };
        const unsubscribes = [
            useDocument.subscribe(schedule),
            useUi.subscribe(schedule),
            useProject.subscribe(schedule),
            useProvidersStore.subscribe(schedule),
            subscribeChatThreads(schedule),
            useSessions.subscribe(schedule),
            useProposals.subscribe(schedule),
            useSettings.subscribe(schedule),
            useChatTextSizes.subscribe(schedule),
            useAgentTrees.subscribe(schedule),
            useServers.subscribe(schedule),
            useWindow.subscribe(schedule),
            useLaunches.subscribe(schedule),
            useNewChat.subscribe(schedule),
            usePromptStacks.subscribe(schedule),
            useSnoozes.subscribe(schedule),
            subscribeOverrides(schedule),
            subscribeCameraHistories(schedule),
            subscribeFocusedEditors(schedule),
            subscribeFocusedLanguages(schedule),
            subscribeCanvases(schedule),
            // Stop recording is on only while one runs.
            subscribeRecording(schedule),
            bridge.onMenuCommand?.(runMenuCommand) ?? (() => undefined)
        ];
        i18next.on('languageChanged', schedule);
        // A terminal taking or losing the keyboard moves the clear key between Clear and the palette.
        window.addEventListener('focusin', schedule);
        window.addEventListener('focusout', schedule);
        send();
        return () => {
            if (timer !== null) {
                clearTimeout(timer);
            }
            i18next.off('languageChanged', schedule);
            window.removeEventListener('focusin', schedule);
            window.removeEventListener('focusout', schedule);
            for (const unsubscribe of unsubscribes) {
                unsubscribe();
            }
        };
    }, []);
}

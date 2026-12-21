import { canRecord, canTakeScreenshots } from '@/capture/availability';
import { isRecording } from '@/capture/flow';
import type { MenuFacts, MenuHost } from '@/commands/menu-context';

declare module '@/commands/menu-context' {
    interface MenuFacts {
        /* What this window can capture, and whether a recording of it runs, which Stop recording ends. */
        capture: { screenshot: boolean; video: boolean; recording: boolean };
    }
}

export function captureFacts(_host: MenuHost): Pick<MenuFacts, 'capture'> {
    return { capture: { screenshot: canTakeScreenshots(), video: canRecord(), recording: isRecording() } };
}

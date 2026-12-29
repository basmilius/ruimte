import { create } from 'zustand';
import type { WindowPicture } from '@/computer/use-computer-frame';

// Each holds the pixels of a window, so only the runs a person is likely to scroll back to.
const MAX_LAST_PICTURES = 8;

interface LastPictures {
    byRun: Readonly<Record<string, WindowPicture>>;
}

/*
 * How the window looked when a run of calls ended, by run, so its card keeps its picture. A machine shows a window only
 * while an agent works in it, so a run that ended before this page opened has none.
 */
export const useLastPictures = create<LastPictures>(() => ({ byRun: {} }));

export function rememberPicture(run: string, picture: WindowPicture): void {
    useLastPictures.setState(({ byRun }) => {
        const others = Object.entries(byRun).filter(([key]) => key !== run);

        return { byRun: Object.fromEntries([...others.slice(1 - MAX_LAST_PICTURES), [run, picture]]) };
    });
}

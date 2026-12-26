import { settleAll } from './settle';

/* Lets a sound that was asked for reach the player: its file's address resolves, then the promises of its play settle. */
export async function soundsSettled(): Promise<void> {
    await import('@/attention/sound-urls');
    await settleAll();
}

/* A `play` port that keeps the pack and the file of each sound, as in `vibes/fall.wav`. */
export function recordPlayed(played: string[]): (url: string) => Promise<void> {
    const folder = '/sounds/';

    return async (url) => {
        played.push(url.slice(url.lastIndexOf(folder) + folder.length));
    };
}

export interface SplashStart {
    /* What the desktop shell says of this window, null in a browser. */
    shell: { splash?: boolean } | null;
    path: string;
    search: string;
    navigation: NavigationTimingType;
}

/*
 * Only a plain start plays the splash screen. The shell knows its own cold start. In a browser that is
 * the bare address: a link that opens something, a sign-in that comes back and a window beside
 * another all carry more, and a reload is no start.
 */
export function playsSplash({ shell, path, search, navigation }: SplashStart): boolean {
    if (navigation !== 'navigate') {
        return false;
    }

    return shell === null ? path === '/' && search === '' : shell.splash === true;
}

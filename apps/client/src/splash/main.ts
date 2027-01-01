import { playSplash } from '@/splash/player';
import { playsSplash } from '@/splash/plays';

/*
 * The splash screen, a script of its own that the page loads before the app (`splash-page.ts`), so its first frame waits on nothing.
 */
const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;

if (playsSplash({ shell: window.ruimteDesktop ?? null, path: location.pathname, search: location.search, navigation: navigation?.type ?? 'navigate' })) {
    playSplash();
}

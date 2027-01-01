import { launchAddressOf, type LaunchConfigEntry } from '@ruimte/contracts';
import type { LaunchView } from '@/launches/model';

export function originOf(url: string): string | null {
    const parsed = URL.parse(url.trim());

    return parsed !== null && (parsed.protocol === 'http:' || parsed.protocol === 'https:') ? parsed.origin : null;
}

/* The launches that serve a page, in the order of the menu. */
export function launchesWithAddress(views: ReadonlyMap<string, LaunchView>, launches: readonly LaunchConfigEntry[]): { view: LaunchView; url: string }[] {
    return launches.flatMap((launch) => {
        const view = views.get(launch.id);
        const url = launchAddressOf(launch);

        return view !== undefined && url !== null && originOf(url) !== null ? [{ view, url }] : [];
    });
}

/* The launch that serves the site of `url`: of several, one that runs, else the first of the menu. */
export function launchServing(views: ReadonlyMap<string, LaunchView>, launches: readonly LaunchConfigEntry[], url: string): LaunchView | null {
    const origin = originOf(url);
    const serving = origin === null ? [] : launchesWithAddress(views, launches).filter((entry) => originOf(entry.url) === origin);

    return (serving.find(({ view }) => view.live) ?? serving[0])?.view ?? null;
}

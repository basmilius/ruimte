import { expect, test } from 'bun:test';
import type { LaunchConfigEntry, LaunchStatus } from '@ruimte/contracts';
import { launchViews } from '@/launches/model';
import { launchesWithAddress, launchServing } from '@/launches/page-launch';

function launch(id: string, url?: string): LaunchConfigEntry {
    return { id, name: id, kind: 'service', command: 'run', shared: false, ...(url === undefined ? {} : { url }) };
}

const LAUNCHES = [launch('worker'), launch('web', 'http://localhost:5199/start'), launch('spare', 'http://localhost:5199'), launch('app', 'myapp://open')];

function views(running: string[] = []) {
    const statuses = running.map((launchId) => [launchId, { launchId, state: 'running', port: 5199 } as LaunchStatus]);

    return launchViews({ rev: 1, launches: LAUNCHES, approved: LAUNCHES.map(({ id }) => id) }, Object.fromEntries(statuses));
}

test('only a launch with a web address serves a page', () => {
    expect(launchesWithAddress(views(), LAUNCHES).map(({ view }) => view.launch.id)).toEqual(['web', 'spare']);
});

test('an address that names a variable is the one the launch runs at, with the private environment first', () => {
    const web = { ...launch('web', 'http://localhost:$PORT'), env: { PORT: '5199' } };
    const own = { ...web, id: 'own', overlay: { env: { PORT: '6000' } } };
    const launches = [web, own, launch('unset', 'http://localhost:$PORT')];
    const found = launchViews({ rev: 1, launches, approved: [] }, {});

    expect(launchesWithAddress(found, launches).map(({ url }) => url)).toEqual(['http://localhost:5199', 'http://localhost:6000']);
    expect(launchServing(found, launches, 'http://localhost:6000/orders')?.launch.id).toBe('own');
});

test('a page belongs to a launch by its origin, and to the one that runs when two share it', () => {
    const at = (url: string, running?: string[]) => launchServing(views(running), LAUNCHES, url)?.launch.id;

    expect(at('http://localhost:5199/orders?page=2')).toBe('web');
    expect(at('http://localhost:5199/', ['spare'])).toBe('spare');
    expect(at('https://localhost:5199/')).toBeUndefined();
    expect(at('http://localhost:5198/')).toBeUndefined();
    expect(at('about:blank')).toBeUndefined();
});

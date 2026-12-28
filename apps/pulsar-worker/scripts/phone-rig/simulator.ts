import { join } from 'node:path';
import { emptyLog, run } from './run.ts';

export const BUNDLE_ID = 'app.ruimte.mobile';

const SIMULATOR_NAME = 'Ruimte Dev';
const PACKAGE_PINS = new URL('../../../ios/Ruimte.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved', import.meta.url);
const BUILD_TURN_TIMEOUT_MS = 15 * 60_000;
const BUILD_TURN_POLL_MS = 5_000;

interface DeviceList {
    devices: Record<string, { udid: string; name: string }[]>;
}

interface DeviceTypeList {
    devicetypes: { identifier: string; name: string }[];
}

/* The newest iPhone Pro this Xcode knows. */
async function newestPhone(): Promise<string> {
    const { devicetypes } = JSON.parse(await run(['xcrun', 'simctl', 'list', 'devicetypes', '-j'])) as DeviceTypeList;
    const generation = (name: string): number => Number(/^iPhone (\d+) Pro$/.exec(name)?.[1] ?? 0);
    const newest = devicetypes.toSorted((a, b) => generation(b.name) - generation(a.name))[0];

    if (newest === undefined || generation(newest.name) === 0) {
        throw new Error('Xcode offers no iPhone Pro simulator; pass one with --simulator <udid>');
    }

    return newest.identifier;
}

/* The simulator the rig keeps for itself, made the first time: it trusts the rig's certificate and stays signed in to its account. */
export async function ownSimulator(): Promise<string> {
    const { devices } = JSON.parse(await run(['xcrun', 'simctl', 'list', 'devices', 'available', '-j'])) as DeviceList;
    const existing = Object.values(devices)
        .flat()
        .find((device) => device.name === SIMULATOR_NAME);

    return existing?.udid ?? (await run(['xcrun', 'simctl', 'create', SIMULATOR_NAME, await newestPhone()])).trim();
}

/* Boots without opening the Simulator app, which would come in front of the person's work. */
export async function boot(simulator: string): Promise<void> {
    await run(['xcrun', 'simctl', 'bootstatus', simulator, '-b']);
}

/*
 * Builds the app of this checkout and answers where it is. Agents share a folder per set of packages because Xcode
 * reuses precompiled WebRTC headers across incompatible versions. Wait if another build has the folder.
 */
export async function buildApp(simulator: string, log: string): Promise<string> {
    const derivedData = `/tmp/ruimte-ios-test-${Bun.hash(await Bun.file(PACKAGE_PINS).bytes()).toString(16)}`;
    const deadline = Date.now() + BUILD_TURN_TIMEOUT_MS;

    for (;;) {
        const child = Bun.spawn(
            [
                ...['apps/ios/ci_scripts/simulator-build.sh', '-project', 'apps/ios/Ruimte.xcodeproj', '-scheme', 'Ruimte', '-configuration', 'Debug'],
                ...['-destination', `id=${simulator}`, '-derivedDataPath', derivedData, 'build']
            ],
            { cwd: join(import.meta.dir, '../../../..'), stdout: await emptyLog(log), stderr: 'ignore' }
        );

        if ((await child.exited) === 0) {
            return join(derivedData, 'Build/Products/Debug-iphonesimulator/Ruimte.app');
        }

        const errors = (await Bun.file(log).text()).split('\n').filter((line) => line.includes('error:'));

        if (!errors.some((line) => line.includes('database is locked')) || Date.now() > deadline) {
            throw new Error(`the app did not build; see ${log}\n${[...new Set(errors)].slice(0, 20).join('\n')}`);
        }

        console.log('build\twaiting for another build of the app to end');
        await Bun.sleep(BUILD_TURN_POLL_MS);
    }
}

/* Installs the app and opens it on the rig's address book, where it signs in by itself. */
export async function openApp(simulator: string, app: string, addressBook: string): Promise<void> {
    await run(['xcrun', 'simctl', 'install', simulator, app]);
    await run(['xcrun', 'simctl', 'spawn', simulator, 'defaults', 'write', BUNDLE_ID, 'ruimte.debug.addressBook', addressBook]);
    await run(['xcrun', 'simctl', 'launch', '--terminate-running-process', simulator, BUNDLE_ID]);
}

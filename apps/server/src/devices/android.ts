import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import type {
    DeviceAction,
    DeviceButton,
    DeviceColorFilter,
    DeviceInfo,
    DevicePermission,
    DevicePower,
    DeviceSettings,
    DeviceTextSize,
    DeviceTool
} from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import { shellQuote } from '../shell-quote.ts';
import { locateAndroidSdk, type AndroidSdk } from './android-sdk.ts';
import { androidTree, parseWmSize } from './android-tree.ts';
import { runCommand, type CommandResult } from './command.ts';
import { DeviceError } from './device-error.ts';
import { isVideo, requireExtension, requireMedia } from './device-paths.ts';
import type { DeviceTree } from './device-tree.ts';
import { DEVICE_READY_WAIT_MS, PASTE_SETTLE_MS, typeInRuns, type DeviceBackend, type DeviceKeyboard, type DeviceSource } from './manager.ts';
import { DeviceRecordings } from './recordings.ts';

type AndroidRunner = (command: string, arguments_: string[]) => Promise<CommandResult>;

/* The same for a command whose output is bytes, such as a png from `exec-out`, which a text decoder would mangle. */
type AndroidBytesRunner = (command: string, arguments_: string[]) => Promise<{ exitCode: number; stdout: Uint8Array; stderr: string }>;

export interface EmulatorProcess {
    readonly exited: Promise<number>;
    output(): string;
}

type EmulatorLauncher = (emulator: string, arguments_: string[], avd: string) => EmulatorProcess;

export interface AvdInfo {
    name: string;
    displayName: string;
    apiLevel: string | null;
    /* An AVD with a hinge sensor, such as a Pixel Fold, which the emulator console folds and unfolds. */
    foldable?: boolean;
}

export interface AndroidBackendOptions {
    locate?: () => AndroidSdk | null;
    run?: AndroidRunner;
    runBytes?: AndroidBytesRunner;
    launch?: EmulatorLauncher;
    readAvds?: (avdHome: string) => Promise<AvdInfo[]>;
    /* Null when this machine has no screen server to push, which leaves a device listed but not viewable. */
    createSource?: ((adb: string, serial: string) => DeviceSource) | null;
    sleep?: (ms: number) => Promise<void>;
    recordings?: DeviceRecordings;
}

interface AdbEntry {
    serial: string;
    state: string;
    model: string | null;
}

interface Probe {
    booted: boolean;
    model: string;
    apiLevel: string;
    talkBack: boolean;
}

interface Booting {
    serial: string;
}

/* Lock is Android's power key already, so power is not announced beside it. */
const BUTTONS: DeviceButton[] = ['back', 'home', 'appSwitcher', 'lock', 'siri', 'volumeUp', 'volumeDown', 'playPause'];
const BASE_TOOLS: DeviceTool[] = [
    'openUrl',
    'launchApp',
    'terminateApp',
    'appearance',
    'textSize',
    'colorFilter',
    'reduceMotion',
    'increaseContrast',
    'showBorders',
    'permissions',
    'capture',
    'record',
    'statusBar',
    'battery',
    'installApp',
    'addMedia'
];

/* SystemUI's demo mode, which draws the status bar of a marketing shot until it is left. */
const DEMO = 'am broadcast -a com.android.systemui.demo -e command';
const CLEAN_STATUS_BAR = [
    'settings put global sysui_demo_allowed 1',
    `${DEMO} enter`,
    `${DEMO} clock -e hhmm 0941`,
    `${DEMO} battery -e level 100 -e plugged false`,
    `${DEMO} network -e wifi show -e level 4`,
    `${DEMO} notifications -e visible false`
].join('; ');

/* Where a device records before the video is pulled; Android's own recorder stops itself after 180 seconds. */
const RECORDING_ON_DEVICE = '/data/local/tmp/ruimte-rec.mp4';
const RECORDING_LIMIT_SECONDS = 180;

const TALKBACK_PACKAGE = 'com.google.android.marvin.talkback';
const TALKBACK_SERVICE = `${TALKBACK_PACKAGE}/${TALKBACK_PACKAGE}.TalkBackService`;

const FONT_SCALES: Record<DeviceTextSize, number> = { small: 0.85, default: 1, large: 1.15, 'extra-large': 1.3 };

const DALTONIZER: Record<Exclude<DeviceColorFilter, 'none'>, string> = { grayscale: '0', 'red-green': '11', 'green-red': '12', 'blue-yellow': '13' };

const ANIMATION_SCALES = ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'];

/* The runtime permissions that stand for each permission a person picks, by the API level that introduced them. */
function permissionsFor(permission: DevicePermission, apiLevel: number): string[] {
    const mediaSplit = apiLevel >= 33;
    switch (permission) {
        case 'camera':
            return ['android.permission.CAMERA'];
        case 'microphone':
            return ['android.permission.RECORD_AUDIO'];
        case 'photos':
            return mediaSplit ? ['android.permission.READ_MEDIA_IMAGES', 'android.permission.READ_MEDIA_VIDEO'] : ['android.permission.READ_EXTERNAL_STORAGE'];
        case 'media-library':
            return mediaSplit ? ['android.permission.READ_MEDIA_AUDIO'] : ['android.permission.READ_EXTERNAL_STORAGE'];
        case 'contacts':
            return ['android.permission.READ_CONTACTS', 'android.permission.WRITE_CONTACTS'];
        case 'calendar':
            return ['android.permission.READ_CALENDAR', 'android.permission.WRITE_CALENDAR'];
        case 'location':
            return ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'];
        case 'motion':
            return ['android.permission.ACTIVITY_RECOGNITION'];
        case 'reminders':
        case 'faceid':
            return [];
    }
}

const PERMISSIONS: DevicePermission[] = ['camera', 'microphone', 'photos', 'contacts', 'calendar', 'location', 'motion', 'media-library'];

const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

const FIRST_EMULATOR_PORT = 5554;
const LAST_EMULATOR_PORT = 5682;
const EMULATOR_SERIAL = /^emulator-(\d+)$/;
const READY_POLL_MS = 1_000;
const READY_ATTEMPTS = DEVICE_READY_WAIT_MS / READY_POLL_MS;

/* Where a device that cannot dump to its own output leaves its tree, for as long as it takes to read it. */
const TREE_DUMP = '/data/local/tmp/ruimte-window.xml';

export function parseAdbDevices(output: string): AdbEntry[] {
    return output
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('List of devices') && !line.startsWith('*'))
        .flatMap((line) => {
            const match = /^(\S+)\s+(.+)$/.exec(line);
            if (!match) {
                return [];
            }
            const rest = match[2]!;
            // A state is one word, or a sentence such as `no permissions (...)` before the `key:value` pairs.
            const state = rest.startsWith('no permissions') ? 'no-permissions' : rest.split(/\s+/)[0]!;
            const model = /\bmodel:(\S+)/.exec(rest)?.[1]?.replaceAll('_', ' ') ?? null;
            return [{ serial: match[1]!, state, model }];
        });
}

function parseIni(text: string): Record<string, string> {
    return Object.fromEntries(
        text.split('\n').flatMap((line) => {
            const index = line.indexOf('=');
            return index > 0 ? [[line.slice(0, index).trim(), line.slice(index + 1).trim()]] : [];
        })
    );
}

/* An API level from `android-35` in a target or a system image folder; a preview names itself instead. */
function apiLevelOf(config: Record<string, string>): string | null {
    for (const value of [config['image.sysdir.1'], config.target]) {
        const match = value ? /android-([^/]+)/.exec(value) : null;
        if (match) {
            return match[1]!;
        }
    }
    return null;
}

export async function readAvdFolder(avdHome: string): Promise<AvdInfo[]> {
    let entries: string[];
    try {
        entries = await readdir(avdHome);
    } catch {
        return [];
    }
    const avds = await Promise.all(
        entries
            .filter((entry) => entry.endsWith('.ini'))
            .map(async (entry): Promise<AvdInfo | null> => {
                const name = entry.slice(0, -'.ini'.length);
                try {
                    const pointer = parseIni(await readFile(join(avdHome, entry), 'utf8'));
                    const folder = pointer.path && isAbsolute(pointer.path) ? pointer.path : join(avdHome, `${name}.avd`);
                    const config = parseIni(await readFile(join(folder, 'config.ini'), 'utf8').catch(() => ''));
                    return {
                        name,
                        displayName: config['avd.ini.displayname'] || name.replaceAll('_', ' '),
                        apiLevel: apiLevelOf(config) ?? apiLevelOf(pointer),
                        foldable: config['hw.sensor.hinge'] === 'yes'
                    };
                } catch {
                    return null;
                }
            })
    );
    return avds.filter((avd): avd is AvdInfo => avd !== null);
}

function defaultRunner(command: string, arguments_: string[]): Promise<CommandResult> {
    return runCommand([command, ...arguments_]);
}

async function defaultBytesRunner(command: string, arguments_: string[]): Promise<{ exitCode: number; stdout: Uint8Array; stderr: string }> {
    const child = Bun.spawn([command, ...arguments_], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    const [exitCode, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).bytes(), new Response(child.stderr).text()]);
    return { exitCode, stdout, stderr };
}

/*
 * Starts an emulator in its own session with its output in a file, so it outlives a daemon restart and
 * a closed pipe cannot take it down, while a start that fails still says why.
 */
function defaultLaunch(emulator: string, arguments_: string[], avd: string): EmulatorProcess {
    const log = join(tmpdir(), `ruimte-emulator-${avd}.log`);
    const descriptor = openSync(log, 'w');
    const child = spawn(emulator, arguments_, { detached: true, stdio: ['ignore', descriptor, descriptor] });
    closeSync(descriptor);
    child.unref();
    const exited = new Promise<number>((resolve) => {
        child.once('exit', (code) => resolve(code ?? 1));
        child.once('error', () => resolve(127));
    });
    return {
        exited,
        output: () => {
            try {
                return readFileSync(log, 'utf8').slice(-4096);
            } catch {
                return '';
            }
        }
    };
}

/* The last few lines of an emulator's output that say why it stopped; empty when none does. */
function startFailure(output: string): string {
    return output
        .split('\n')
        .filter((line) => /error|fatal|panic/i.test(line))
        .slice(-3)
        .join('\n')
        .trim();
}

/*
 * Android emulators and phones through adb. An emulator is known by its AVD name whether it runs or
 * not, so a view keeps its device across a boot; a phone is known by its serial. The list is read every
 * second while a device surface is open, so what a device answers once is kept until adb loses it.
 */
export class AndroidBackend implements DeviceBackend {
    readonly id = 'android';
    readonly platform = 'android' as const;
    private readonly locate: () => AndroidSdk | null;
    private readonly run: AndroidRunner;
    private readonly runBytes: AndroidBytesRunner;
    private readonly launch: EmulatorLauncher;
    private readonly readAvds: (avdHome: string) => Promise<AvdInfo[]>;
    private readonly createStreamSource: ((adb: string, serial: string) => DeviceSource) | null;
    private readonly sleep: (ms: number) => Promise<void>;
    private located: AndroidSdk | null = null;
    private readonly avdNames = new Map<string, string>();
    private readonly probes = new Map<string, Probe>();
    private readonly booting = new Map<string, Booting>();
    private serials: ReadonlyMap<string, string> = new Map();
    private readonly recordings: DeviceRecordings;
    /* What the shell cannot read back, as this daemon last set it; unknown again after a restart of the daemon or once adb lost the device. */
    private readonly statusBars = new Map<string, DeviceSettings['statusBar']>();
    private readonly batteries = new Map<string, NonNullable<DeviceSettings['battery']>>();
    private foldable: ReadonlySet<string> = new Set();

    constructor(options: AndroidBackendOptions = {}) {
        this.recordings = options.recordings ?? new DeviceRecordings();
        this.locate = options.locate ?? (() => locateAndroidSdk());
        this.run = options.run ?? defaultRunner;
        this.runBytes = options.runBytes ?? defaultBytesRunner;
        this.launch = options.launch ?? defaultLaunch;
        this.readAvds = options.readAvds ?? readAvdFolder;
        this.createStreamSource = options.createSource ?? null;
        this.sleep = options.sleep ?? ((ms) => Bun.sleep(ms));
    }

    async list(): Promise<DeviceInfo[]> {
        const sdk = this.sdk();
        const connected = await this.connected(sdk);
        const avds = await this.readAvds(sdk.avdHome);
        const devices: DeviceInfo[] = [];
        const running = new Map<string, AdbEntry>();
        // Swapped in whole at the end, since a tool may read them while a device that is still booting holds this list up.
        const serials = new Map<string, string>();

        for (const entry of connected) {
            if (!EMULATOR_SERIAL.test(entry.serial)) {
                const phone = await this.physical(sdk, entry);
                devices.push(phone);

                if (phone.state === 'booted') {
                    serials.set(entry.serial, entry.serial);
                }

                continue;
            }
            const name = await this.avdName(sdk, entry.serial);
            if (name !== null) {
                running.set(name, entry);
            }
        }
        for (const [name, booting] of this.booting) {
            if (!running.has(name)) {
                running.set(name, { serial: booting.serial, state: 'starting', model: null });
            }
        }
        const known = new Set(avds.map((avd) => avd.name));
        for (const name of running.keys()) {
            if (!known.has(name)) {
                avds.push({ name, displayName: name.replaceAll('_', ' '), apiLevel: null });
            }
        }
        for (const avd of avds) {
            const entry = running.get(avd.name) ?? null;

            if (entry !== null) {
                serials.set(avd.name, entry.serial);
            }

            devices.push(await this.emulator(sdk, avd, entry));
        }
        this.serials = serials;
        this.foldable = new Set(avds.filter((avd) => avd.foldable === true).map((avd) => avd.name));

        return devices;
    }

    async boot(deviceId: string): Promise<DeviceInfo> {
        const current = await this.find(deviceId);
        if (current.kind !== 'simulator') {
            throw new DeviceError('device-action-unavailable', 'A phone cannot be started by Ruimte');
        }
        if (current.state !== 'shutdown') {
            return current;
        }
        // Another start may have launched it while this one looked; the emulator refuses a second instance of one AVD.
        if (this.booting.has(deviceId)) {
            return this.find(deviceId);
        }
        return this.start(deviceId, []);
    }

    /* An emulator is listed as booted only once `sys.boot_completed` is set, so this asks until it is, for as long as an agent's start waits. */
    async ready(deviceId: string): Promise<DeviceInfo> {
        let current = await this.find(deviceId);
        for (let attempt = 0; attempt < READY_ATTEMPTS && current.state === 'transitioning'; attempt += 1) {
            await this.sleep(READY_POLL_MS);
            current = await this.find(deviceId);
        }
        return current;
    }

    private async start(deviceId: string, extra: readonly string[]): Promise<DeviceInfo> {
        const sdk = this.sdk();
        if (sdk.emulator === null) {
            throw new DeviceError('emulator-unavailable', 'The Android emulator is not installed in the Android SDK');
        }
        const port = this.freeEmulatorPort();
        const serial = `emulator-${port}`;
        const process = this.launch(sdk.emulator, ['-avd', deviceId, '-port', String(port), '-no-window', '-no-boot-anim', ...extra], deviceId);
        const booting: Booting = { serial };
        this.booting.set(deviceId, booting);
        this.avdNames.set(serial, deviceId);
        let exitCode: number | null = null;
        void process.exited.then((code) => {
            exitCode = code;
            if (this.booting.get(deviceId) === booting) {
                this.booting.delete(deviceId);
            }
        });
        // A start that cannot work (no hardware acceleration, a broken image) ends within seconds; report that instead of a start that never finishes.
        for (let attempt = 0; attempt < 30; attempt += 1) {
            if (exitCode !== null) {
                this.avdNames.delete(serial);
                throw new DeviceError('emulator-failed', startFailure(process.output()) || `The emulator stopped while starting (exit code ${exitCode})`);
            }
            if (await this.isConnected(sdk, serial)) {
                break;
            }
            await this.sleep(500);
        }
        return this.find(deviceId);
    }

    async shutdown(deviceId: string): Promise<DeviceInfo> {
        const current = await this.find(deviceId);
        if (current.kind !== 'simulator') {
            throw new DeviceError('device-action-unavailable', 'A phone cannot be shut down by Ruimte');
        }
        const serial = this.serials.get(deviceId);
        if (current.state === 'shutdown' || serial === undefined) {
            return current;
        }
        const sdk = this.sdk();
        this.recordings.drop(deviceId);
        await this.adbOn(serial, ['emu', 'kill']);
        this.booting.delete(deviceId);
        for (let attempt = 0; attempt < 20; attempt += 1) {
            if (!(await this.isConnected(sdk, serial))) {
                break;
            }
            await this.sleep(500);
        }
        return this.find(deviceId);
    }

    /* An emulator stops if it runs and starts again from a wiped data partition; a phone is never erased. */
    private async erase(deviceId: string): Promise<void> {
        const current = await this.find(deviceId);
        if (current.kind !== 'simulator') {
            throw new DeviceError('device-action-unavailable', 'Ruimte never erases a phone');
        }
        if (current.state !== 'shutdown') {
            await this.shutdown(deviceId);
        }
        await this.start(deviceId, ['-wipe-data']);
    }

    async detail(deviceId: string): Promise<DeviceSettings> {
        const { serial, probe } = await this.booted(deviceId);
        const sections = (
            await this.shell(
                serial,
                [
                    'cmd uimode night',
                    'settings get system font_scale',
                    ...ANIMATION_SCALES.map((setting) => `settings get global ${setting}`),
                    'settings get secure high_text_contrast_enabled',
                    'settings get secure accessibility_display_daltonizer_enabled',
                    'settings get secure accessibility_display_daltonizer',
                    'getprop debug.layout',
                    'settings get secure enabled_accessibility_services'
                ].join('; echo @@; ')
            )
        )
            .split(/^@@$/m)
            .map((section) => section.trim());
        const [
            night = '',
            fontScale = '',
            windowScale = '',
            transitionScale = '',
            animatorScale = '',
            contrast = '',
            filterOn = '',
            filter = '',
            layout = '',
            services = ''
        ] = sections;
        const scale = Number.parseFloat(fontScale);
        const animationOff = [windowScale, transitionScale, animatorScale].every((value) => value !== 'null' && Number.parseFloat(value) === 0);
        const appearance = /Night mode: yes/.test(night) ? 'dark' : /Night mode: no/.test(night) ? 'light' : undefined;
        return {
            ...(appearance ? { appearance } : {}),
            textSize: nearestTextSize(Number.isFinite(scale) ? scale : 1),
            reduceMotion: animationOff,
            increaseContrast: contrast === '1',
            colorFilter: colorFilterOf(filterOn, filter),
            showBorders: layout === 'true',
            ...(probe.talkBack ? { voiceOver: services.split(':').includes(TALKBACK_SERVICE) } : {}),
            ...(this.foldable.has(deviceId) ? hingeOf(await this.shell(serial, 'cmd device_state state').catch(() => '')) : {}),
            ...(this.statusBars.has(deviceId) ? { statusBar: this.statusBars.get(deviceId) } : {}),
            ...(this.batteries.has(deviceId) ? { battery: this.batteries.get(deviceId) } : {}),
            ...this.recordings.settingsOf(deviceId)
        };
    }

    /* An emulator's battery is the console's to set and stands for nothing real, so only a phone answers. */
    async power(deviceId: string): Promise<DevicePower | null> {
        const { serial, emulator } = await this.booted(deviceId);
        if (emulator) {
            return null;
        }
        const fake = this.batteries.get(deviceId);
        if (fake !== undefined) {
            return { level: fake.level, plugged: fake.charging, charging: fake.charging, simulated: true };
        }
        return batteryOf(await this.shell(serial, 'dumpsys battery'));
    }

    async startRecording(deviceId: string, file: string): Promise<void> {
        const { serial } = await this.booted(deviceId);
        this.recordings.start(
            deviceId,
            file,
            [this.sdk().adb, '-s', serial, 'shell', 'screenrecord', '--time-limit', String(RECORDING_LIMIT_SECONDS), RECORDING_ON_DEVICE],
            null
        );
    }

    /* The recorder finishes its file on an interrupt sent on the device itself, which a signal to the local adb does not reach. */
    async stopRecording(deviceId: string): Promise<string> {
        const { serial } = await this.booted(deviceId);
        return this.recordings.stop(
            deviceId,
            async () => {
                await bestEffort('shell', this.shell(serial, 'pkill -INT screenrecord'));
            },
            async (file) => {
                await this.adbOn(serial, ['pull', RECORDING_ON_DEVICE, file]);
                await bestEffort('shell', this.shell(serial, `rm -f ${RECORDING_ON_DEVICE}`));
            }
        );
    }

    closeAll(): void {
        this.recordings.dropAll();
    }

    async action(deviceId: string, action: DeviceAction, session: DeviceSource | null = null): Promise<DeviceSettings> {
        if (action.action === 'erase') {
            await this.erase(deviceId);
            return {};
        }
        const { serial, probe, emulator } = await this.booted(deviceId);
        switch (action.action) {
            case 'setAppearance':
                await this.shell(serial, `cmd uimode night ${action.value === 'dark' ? 'yes' : 'no'}`);
                break;
            case 'setTextSize':
                await this.shell(serial, `settings put system font_scale ${FONT_SCALES[action.value]}`);
                break;
            case 'setToggle':
                await this.toggle(serial, probe, action.setting, action.value);
                break;
            case 'setColorFilter':
                await this.shell(
                    serial,
                    action.value === 'none'
                        ? 'settings put secure accessibility_display_daltonizer_enabled 0'
                        : `settings put secure accessibility_display_daltonizer ${DALTONIZER[action.value]}; settings put secure accessibility_display_daltonizer_enabled 1`
                );
                break;
            case 'setLocation':
                if (!emulator) {
                    throw new DeviceError('device-action-unavailable', 'A phone takes a simulated location only from an app');
                }
                // The emulator console takes longitude first.
                await this.console(serial, ['geo', 'fix', String(action.longitude), String(action.latitude)]);
                break;
            case 'setPermission':
                await this.permission(serial, probe, requirePackage(action.appId), action.permission, action.decision);
                break;
            case 'openUrl': {
                const output = await this.shell(serial, `am start -a android.intent.action.VIEW -d ${shellQuote(action.url)}`);
                const failure = /^Error: .*$/m.exec(output);
                if (failure) {
                    throw new DeviceError('adb-failed', failure[0]);
                }
                break;
            }
            case 'launchApp':
                await this.launchApp(serial, requirePackage(action.appId));
                break;
            case 'terminateApp':
                await this.shell(serial, `am force-stop ${shellQuote(requirePackage(action.appId))}`);
                break;
            case 'setStatusBar':
                await this.shell(serial, action.value === 'clean' ? CLEAN_STATUS_BAR : `${DEMO} exit`);
                this.statusBars.set(deviceId, action.value);
                break;
            case 'setBattery':
                if (emulator) {
                    await this.console(serial, ['power', 'capacity', String(action.level)]);
                    await this.console(serial, ['power', 'ac', action.charging ? 'on' : 'off']);
                } else {
                    await this.shell(serial, `dumpsys battery set level ${action.level}; dumpsys battery set ac ${action.charging ? 1 : 0}`);
                }
                this.batteries.set(deviceId, { level: action.level, charging: action.charging });
                break;
            case 'resetBattery':
                if (emulator) {
                    await this.console(serial, ['power', 'capacity', '100']);
                    await this.console(serial, ['power', 'ac', 'on']);
                } else {
                    await this.shell(serial, 'dumpsys battery reset');
                }
                this.batteries.delete(deviceId);
                break;
            case 'biometric':
                // Only the emulator has a sensor to touch, and a fingerprint is enrolled in Settings on the device.
                if (!emulator || action.sensor !== 'finger' || action.event === 'enroll' || action.event === 'unenroll') {
                    throw new DeviceError('device-action-unavailable', 'Android takes only a fingerprint touch, on an emulator');
                }
                await this.console(serial, ['finger', 'touch', action.event === 'match' ? '1' : '99']);
                break;
            case 'setAllPermissions':
                await this.allPermissions(serial, probe, requirePackage(action.appId), action.decision);
                break;
            case 'installApp': {
                requireExtension(action.path, ['.apk'], 'an .apk');
                const installed = await this.adbOn(serial, ['install', '-r', action.path]);
                const failure = /^Failure.*$/m.exec(installed.stdout);
                if (failure) {
                    throw new DeviceError('adb-failed', failure[0]);
                }
                break;
            }
            case 'addMedia':
                requireMedia(action.paths);
                for (const path of action.paths) {
                    await this.addMedia(serial, path);
                }
                break;
            case 'setFold':
                if (!emulator || !this.foldable.has(deviceId)) {
                    throw new DeviceError('device-action-unavailable', 'Only an emulator with a hinge folds');
                }
                // The console knows folded and unfolded alone, so every pose but closed opens the device.
                await this.console(serial, [action.value === 'closed' ? 'fold' : 'unfold']);
                // Whether the screen server starts a picture of the new size by itself is unverified, so a fresh one is asked for.
                session?.requestKeyFrame?.();
                break;
            case 'setHinge':
                throw new DeviceError('device-action-unavailable', 'An Android emulator folds closed or open, not to an angle');
            default:
                throw new DeviceError('device-action-unavailable', 'This tool does not exist on Android');
        }
        return this.detail(deviceId);
    }

    async screenshot(deviceId: string): Promise<Uint8Array> {
        const { serial } = await this.booted(deviceId);
        let result: Awaited<ReturnType<AndroidBytesRunner>>;
        try {
            result = await this.runBytes(this.sdk().adb, ['-s', serial, 'exec-out', 'screencap', '-p']);
        } catch {
            throw new DeviceError('adb-unavailable', 'adb could not be started');
        }
        if (result.exitCode !== 0 || result.stdout.byteLength === 0) {
            throw new DeviceError('device-capture-failed', result.stderr.trim() || 'adb could not capture the device screen');
        }
        return result.stdout;
    }

    /*
     * The screen's elements from uiautomator, written to its own output so no file is left on the
     * device; a device that cannot write there dumps to a file that is read and removed.
     */
    async tree(deviceId: string): Promise<DeviceTree> {
        const { serial } = await this.booted(deviceId);
        const [dump, size] = await Promise.all([this.adbOn(serial, ['exec-out', 'uiautomator', 'dump', '/dev/tty']), this.shell(serial, 'wm size')]);
        const screen = parseWmSize(size);
        if (screen === null) {
            throw new DeviceError('invalid-adb-output', 'adb did not say how large the screen is');
        }
        let xml = dump.stdout;
        if (!xml.includes('<hierarchy')) {
            xml = await this.shell(serial, `uiautomator dump ${TREE_DUMP} >/dev/null && cat ${TREE_DUMP}; rm -f ${TREE_DUMP}`);
        }
        const tree = androidTree(xml, screen);
        if (tree === null) {
            throw new DeviceError('device-tree-failed', `uiautomator wrote no tree: ${(xml.trim() || dump.stdout.trim() || 'no output').slice(0, 300)}`);
        }
        return tree;
    }

    /*
     * Pastes the text in through the device clipboard, which it replaces, over the screen server's
     * control socket: `input text` knows no character past ASCII, and the shell has no clipboard.
     */
    async type(_deviceId: string, text: string, keyboard: () => Promise<DeviceKeyboard>): Promise<void> {
        const session = await keyboard();
        await typeInRuns(
            text,
            (usage) => session.keys([usage]),
            async (run) => {
                await session.paste(run);
                await this.sleep(PASTE_SETTLE_MS);
            }
        );
    }

    createSource(deviceId: string): DeviceSource {
        const serial = this.serials.get(deviceId);
        if (serial === undefined) {
            throw new DeviceError('device-not-booted', 'Start the device before opening it');
        }
        if (this.createStreamSource === null) {
            throw new DeviceError('scrcpy-unavailable', 'The Android screen server is not installed beside Ruimte');
        }
        return this.createStreamSource(this.sdk().adb, serial);
    }

    private sdk(): AndroidSdk {
        this.located ??= this.locate();
        if (this.located === null) {
            throw new DeviceError('adb-unavailable', 'The Android SDK was not found on this machine');
        }
        return this.located;
    }

    private freeEmulatorPort(): number {
        const used = new Set([...this.avdNames.keys(), ...[...this.booting.values()].map((booting) => booting.serial)]);
        let port = FIRST_EMULATOR_PORT;
        while (used.has(`emulator-${port}`) && port < LAST_EMULATOR_PORT) {
            port += 2;
        }
        return port;
    }

    private async isConnected(sdk: AndroidSdk, serial: string): Promise<boolean> {
        return (await this.connected(sdk)).some((entry) => entry.serial === serial);
    }

    private async connected(sdk: AndroidSdk): Promise<AdbEntry[]> {
        const entries = parseAdbDevices((await this.adb(sdk, ['devices', '-l'])).stdout);
        const present = new Set(entries.filter((entry) => entry.state === 'device').map((entry) => entry.serial));
        for (const serial of [...this.probes.keys()]) {
            if (!present.has(serial)) {
                const deviceId = this.avdNames.get(serial) ?? serial;
                this.probes.delete(serial);
                this.statusBars.delete(deviceId);
                this.batteries.delete(deviceId);
            }
        }
        const listed = new Set(entries.map((entry) => entry.serial));
        const starting = new Set([...this.booting.values()].map((booting) => booting.serial));
        for (const serial of [...this.avdNames.keys()]) {
            if (!listed.has(serial) && !starting.has(serial)) {
                this.avdNames.delete(serial);
            }
        }
        return entries;
    }

    private async avdName(sdk: AndroidSdk, serial: string): Promise<string | null> {
        const known = this.avdNames.get(serial);
        if (known !== undefined) {
            return known;
        }
        const result = await this.run(sdk.adb, ['-s', serial, 'emu', 'avd', 'name']).catch(() => null);
        const name = result?.exitCode === 0 ? result.stdout.split('\n')[0]!.trim() : '';
        if (name === '' || name === 'OK' || name.startsWith('KO')) {
            return null;
        }
        this.avdNames.set(serial, name);
        return name;
    }

    /* What a device says about itself, asked in one shell and kept once it finished booting. */
    private async probe(sdk: AndroidSdk, serial: string): Promise<Probe | null> {
        const known = this.probes.get(serial);
        if (known) {
            return known;
        }
        const result = await this.run(sdk.adb, [
            '-s',
            serial,
            'shell',
            `getprop sys.boot_completed; getprop ro.product.model; getprop ro.build.version.sdk; pm path ${TALKBACK_PACKAGE} 2>/dev/null`
        ]).catch(() => null);
        if (result === null) {
            return null;
        }
        const lines = result.stdout.split('\n').map((line) => line.trim());
        const probe: Probe = {
            booted: lines[0] === '1',
            model: lines[1] ?? '',
            apiLevel: lines[2] ?? '',
            talkBack: lines.slice(3).some((line) => line.startsWith('package:'))
        };
        if (probe.booted) {
            this.probes.set(serial, probe);
        }
        return probe;
    }

    private async emulator(sdk: AndroidSdk, avd: AvdInfo, entry: AdbEntry | null): Promise<DeviceInfo> {
        let state: DeviceInfo['state'] = 'shutdown';
        let probe: Probe | null = null;
        if (entry !== null) {
            probe = entry.state === 'device' ? await this.probe(sdk, entry.serial) : null;
            state = probe?.booted ? 'booted' : 'transitioning';
        }
        const apiLevel = avd.apiLevel ?? (probe?.apiLevel || null);
        const streaming = this.createStreamSource !== null;
        return {
            deviceId: avd.name,
            backendId: this.id,
            platform: this.platform,
            kind: 'simulator',
            name: avd.displayName,
            runtime: apiLevel ? `API ${apiLevel}` : 'Android',
            state,
            capabilities: {
                boot: sdk.emulator !== null,
                shutdown: true,
                stream: streaming,
                input: streaming,
                screenshot: true,
                buttons: BUTTONS,
                tools: [
                    ...BASE_TOOLS,
                    ...(probe?.talkBack ? (['voiceOver'] as const) : []),
                    'location',
                    'biometrics',
                    ...(avd.foldable === true ? (['fold'] as const) : []),
                    ...sessionTools(streaming),
                    ...(sdk.emulator === null ? [] : (['erase'] as const))
                ],
                permissions: PERMISSIONS
            }
        };
    }

    private async physical(sdk: AndroidSdk, entry: AdbEntry): Promise<DeviceInfo> {
        const probe = entry.state === 'device' ? await this.probe(sdk, entry.serial) : null;
        const ready = probe?.booted === true;
        const streaming = ready && this.createStreamSource !== null;
        return {
            deviceId: entry.serial,
            backendId: this.id,
            platform: this.platform,
            kind: 'physical',
            name: probe?.model || entry.model || 'Android device',
            runtime: probe?.apiLevel ? `API ${probe.apiLevel}` : 'Android',
            state: ready ? 'booted' : entry.state === 'device' ? 'transitioning' : 'shutdown',
            ...(entry.state === 'device' ? {} : { reason: entry.state }),
            capabilities: {
                boot: false,
                shutdown: false,
                stream: streaming,
                input: streaming,
                screenshot: ready,
                buttons: BUTTONS,
                tools: [...BASE_TOOLS, ...(probe?.talkBack ? (['voiceOver'] as const) : []), ...sessionTools(streaming)],
                permissions: PERMISSIONS
            }
        };
    }

    private async booted(deviceId: string): Promise<{ serial: string; probe: Probe; emulator: boolean }> {
        if (!this.serials.has(deviceId)) {
            await this.find(deviceId);
        }
        const serial = this.serials.get(deviceId);
        const probe = serial === undefined ? undefined : this.probes.get(serial);
        if (serial === undefined || probe === undefined) {
            throw new DeviceError('device-not-booted', 'Start the device before using its tools');
        }
        return { serial, probe, emulator: EMULATOR_SERIAL.test(serial) };
    }

    private async toggle(serial: string, probe: Probe, setting: string, value: boolean): Promise<void> {
        switch (setting) {
            case 'reduceMotion':
                await this.shell(serial, ANIMATION_SCALES.map((scale) => `settings put global ${scale} ${value ? 0 : 1}`).join('; '));
                return;
            case 'increaseContrast':
                await this.shell(serial, `settings put secure high_text_contrast_enabled ${value ? 1 : 0}`);
                return;
            case 'showBorders':
                // Only screens drawn after this pick it up; Android offers no way to redraw the ones already open.
                await this.shell(serial, `setprop debug.layout ${value}`);
                return;
            case 'voiceOver': {
                if (!probe.talkBack) {
                    throw new DeviceError('device-action-unavailable', 'TalkBack is not installed on this device');
                }
                const current = (await this.shell(serial, 'settings get secure enabled_accessibility_services')).trim();
                const services = current === 'null' || current === '' ? [] : current.split(':').filter((service) => service !== TALKBACK_SERVICE);
                const next = value ? [...services, TALKBACK_SERVICE] : services;
                await this.shell(
                    serial,
                    next.length === 0
                        ? 'settings delete secure enabled_accessibility_services'
                        : `settings put secure enabled_accessibility_services ${shellQuote(next.join(':'))}; settings put secure accessibility_enabled 1`
                );
                return;
            }
            default:
                throw new DeviceError('device-action-unavailable', 'This setting does not exist on Android');
        }
    }

    private async permission(serial: string, probe: Probe, appId: string, permission: DevicePermission, decision: 'grant' | 'revoke' | 'reset'): Promise<void> {
        const names = permissionsFor(permission, Number.parseInt(probe.apiLevel, 10) || 0);
        if (names.length === 0) {
            throw new DeviceError('device-action-unavailable', 'This permission does not exist on Android');
        }
        // An app asks for some of the permissions behind a choice and not always all of them, so one that applies is enough.
        const failures: string[] = [];
        for (const name of names) {
            const command =
                decision === 'reset'
                    ? `pm revoke ${shellQuote(appId)} ${name}; pm clear-permission-flags ${shellQuote(appId)} ${name} user-set user-fixed`
                    : `pm ${decision} ${shellQuote(appId)} ${name}`;
            await this.shell(serial, command).catch((error: unknown) => failures.push(error instanceof Error ? error.message : String(error)));
        }
        if (failures.length === names.length) {
            throw new DeviceError('adb-failed', failures[0]!);
        }
    }

    /*
     * Pushes a picture or a video where the gallery looks and asks for it to be scanned. The broadcast
     * is the old way and the provider call the new one; which of them Android 14 and later still
     * honor is unverified, so both are asked and a refusal of the second is not a failure.
     */
    private async addMedia(serial: string, path: string): Promise<void> {
        const remote = `${isVideo(path) ? '/sdcard/Movies' : '/sdcard/Pictures'}/${basename(path)}`;
        await this.adbOn(serial, ['push', path, remote]);
        await this.shell(
            serial,
            `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shellQuote(`file://${encodeURI(remote)}`)} >/dev/null; content call --uri content://media/external/file --method scan_file --arg ${shellQuote(remote)} >/dev/null 2>&1; true`
        );
    }

    /* Every permission this device has, the ones an app does not ask for skipped; refused only when none applied. */
    private async allPermissions(serial: string, probe: Probe, appId: string, decision: 'grant' | 'revoke' | 'reset'): Promise<void> {
        const failures: unknown[] = [];
        for (const permission of PERMISSIONS) {
            await this.permission(serial, probe, appId, permission, decision).catch((error: unknown) => failures.push(error));
        }
        if (failures.length === PERMISSIONS.length) {
            throw failures[0];
        }
    }

    private async launchApp(serial: string, appId: string): Promise<void> {
        try {
            // Android versions differ in the stream monkey complains on, and `adb` reports stdout only when stderr is empty.
            await this.shell(serial, `monkey -p ${shellQuote(appId)} -c android.intent.category.LAUNCHER 1 2>&1`);
        } catch (error) {
            if (error instanceof DeviceError && error.message.includes('No activities found to run')) {
                throw new DeviceError('adb-failed', `${appId} has no app to open on this device`);
            }

            throw error;
        }
    }

    /* The emulator console, which a phone does not have. adb exits 0 whatever the console answers. */
    private async console(serial: string, arguments_: string[]): Promise<void> {
        const { stdout } = await this.adbOn(serial, ['emu', ...arguments_]);
        const refusal = /^KO\b.*$/m.exec(stdout);

        if (refusal) {
            throw new DeviceError('adb-failed', refusal[0].trim());
        }
    }

    private async shell(serial: string, script: string): Promise<string> {
        return (await this.adbOn(serial, ['shell', script])).stdout;
    }

    private adbOn(serial: string, arguments_: string[]): Promise<CommandResult> {
        return this.adb(this.sdk(), ['-s', serial, ...arguments_]);
    }

    private async adb(sdk: AndroidSdk, arguments_: string[]): Promise<CommandResult> {
        let result: CommandResult;
        try {
            result = await this.run(sdk.adb, arguments_);
        } catch {
            this.located = null;
            throw new DeviceError('adb-unavailable', 'adb could not be started');
        }
        if (result.exitCode !== 0) {
            throw new DeviceError('adb-failed', result.stderr.trim() || result.stdout.trim() || 'adb failed');
        }
        return result;
    }

    private async find(deviceId: string): Promise<DeviceInfo> {
        const device = (await this.list()).find((candidate) => candidate.deviceId === deviceId);
        if (!device) {
            throw new DeviceError('device-not-found', 'The Android device is no longer available');
        }
        return device;
    }
}

/*
 * The hinge a foldable reports, from the state `cmd device_state state` commits: closed is 0 and
 * open 180, a half open device 90. Absent when the output names no state this knows.
 */
export function hingeOf(output: string): Pick<DeviceSettings, 'hinge'> {
    const name = /Committed state:.*?name='([^']+)'/.exec(output)?.[1]?.toUpperCase();
    if (name === undefined) {
        return {};
    }
    if (name.includes('HALF')) {
        return { hinge: 90 };
    }
    if (name.includes('CLOSE') || name.includes('FOLD')) {
        return { hinge: 0 };
    }
    return name.includes('OPEN') ? { hinge: 180 } : {};
}

/* The tools that go through the screen server's session, so only a device that can stream has them. */
function sessionTools(streaming: boolean): DeviceTool[] {
    return streaming ? ['clipboard', 'keyboard'] : [];
}

const POWER_SOURCES: ReadonlyArray<[field: string, source: string]> = [
    ['ac powered', 'ac'],
    ['usb powered', 'usb'],
    ['wireless powered', 'wireless'],
    ['dock powered', 'dock']
];
// BatteryManager.BATTERY_STATUS_CHARGING.
const STATUS_CHARGING = '2';

/*
 * The output of `dumpsys battery`, or null when it holds no level. Android marks a dump whose values
 * were set with `dumpsys battery set` as having its updates stopped, which says a level is fake even
 * after a daemon restart forgot setting it.
 */
export function batteryOf(dump: string): DevicePower | null {
    const fields = new Map<string, string>();
    for (const line of dump.split('\n')) {
        const match = /^\s*([A-Za-z][A-Za-z ]*):\s*(.*?)\s*$/.exec(line);
        if (match !== null) {
            fields.set(match[1]!.toLowerCase(), match[2]!);
        }
    }
    const level = Number.parseInt(fields.get('level') ?? '', 10);
    const scale = Number.parseInt(fields.get('scale') ?? '100', 10);
    if (!Number.isFinite(level) || !Number.isFinite(scale) || scale <= 0) {
        return null;
    }
    const source = POWER_SOURCES.find(([field]) => fields.get(field) === 'true')?.[1];
    return {
        level: Math.max(0, Math.min(100, Math.round((level * 100) / scale))),
        plugged: source !== undefined,
        charging: fields.get('status') === STATUS_CHARGING,
        ...(source === undefined ? {} : { source }),
        ...(/UPDATES STOPPED/.test(dump) ? { simulated: true } : {})
    };
}

function nearestTextSize(scale: number): DeviceTextSize {
    return (Object.entries(FONT_SCALES) as Array<[DeviceTextSize, number]>).reduce((best, candidate) =>
        Math.abs(candidate[1] - scale) < Math.abs(best[1] - scale) ? candidate : best
    )[0];
}

function colorFilterOf(enabled: string, value: string): DeviceColorFilter | undefined {
    if (enabled !== '1') {
        return 'none';
    }
    const match = (Object.entries(DALTONIZER) as Array<[Exclude<DeviceColorFilter, 'none'>, string]>).find(([, code]) => code === value);
    return match?.[0];
}

function requirePackage(appId: string): string {
    if (!PACKAGE_NAME.test(appId)) {
        throw new DeviceError('device-action-unavailable', `${appId} is not an Android package name`);
    }
    return appId;
}

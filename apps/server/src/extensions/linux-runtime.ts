import { join } from 'node:path';
import { ExtensionRefusal } from './refusal.ts';

export type LinuxArch = 'arm64' | 'x64';

/* A program the machine describes for a start, in the shape a step of a machine source takes. */
interface RuntimeStep {
    title: string;
    spawn: { command: string; args: string[] };
}

/*
 * Ruimte for Linux of the version this machine runs: the folder on this computer that holds `ruimte` once the step ran,
 * for a source to mount read only, and the step that puts it there, which every start runs again and which does
 * nothing when it is there already.
 */
export interface LinuxRuntime {
    version: string;
    folder: string;
    step: RuntimeStep;
}

/* Where Ruimte for Linux comes from on this machine. Throws an `ExtensionRefusal` with a reason a person reads. */
export interface LinuxRuntimes {
    describe(arch: LinuxArch): Promise<LinuxRuntime>;
}

export const NPM_REGISTRY = 'https://registry.npmjs.org';

/* The subcommand of the daemon's own binary that downloads and checks the package (`cli/linux-runtime.ts`). */
export const LINUX_RUNTIME_COMMAND = 'linux-runtime';

/* The architecture an extension asked for, or this computer's own, which a container engine runs without emulation. */
export function linuxArchOf(wanted: unknown, own: string = process.arch): LinuxArch {
    const arch = (wanted as { arch?: unknown } | null | undefined)?.arch;

    if (arch === undefined) {
        return own === 'x64' ? 'x64' : 'arm64';
    }

    if (arch !== 'arm64' && arch !== 'x64') {
        throw new ExtensionRefusal('invalid-input', 'machine.linuxRuntime takes arch arm64 or x64');
    }

    return arch;
}

/* The platform package of a version, as `packages/npm` publishes it. */
export function linuxPackageName(arch: LinuxArch): string {
    return `@ruimte/linux-${arch}`;
}

/*
 * A daemon from a checkout: that checkout's own daemon, compiled for Linux, so a container runs the code being worked
 * on. The compile skips itself while nothing it read changed (`--unless-current` of `scripts/compile.ts`).
 */
export function checkoutLinuxRuntimes(options: { repository: string; version: string; bun: string }): LinuxRuntimes {
    return {
        describe: async (arch) => ({
            version: options.version,
            folder: join(options.repository, 'apps', 'server', 'dist', `linux-${arch}`),
            step: {
                title: 'Build Ruimte for Linux from this checkout, unless nothing changed',
                spawn: {
                    command: options.bun,
                    args: [join(options.repository, 'apps', 'server', 'scripts', 'compile.ts'), '--target', `linux-${arch}`, '--unless-current']
                }
            }
        })
    };
}

interface Published {
    tarball: string;
    integrity: string;
}

function publishedOf(answer: unknown): Published | null {
    const dist = (answer as { dist?: { tarball?: unknown; integrity?: unknown } } | null)?.dist;

    if (typeof dist?.tarball !== 'string' || typeof dist.integrity !== 'string' || !dist.integrity.startsWith('sha512-')) {
        return null;
    }

    return { tarball: dist.tarball, integrity: dist.integrity };
}

export interface NpmLinuxRuntimeOptions {
    version: string;
    /* The machine's home, under which the package is kept once downloaded. */
    home: string;
    /* The daemon's own binary, which runs the download as a step of the start. */
    executable: string;
    fetch: typeof fetch;
}

/*
 * A compiled daemon: the published platform package of its own version, which holds the daemon of the same release.
 * npm is asked where it is when a start is described, so a version npm has none of ends before a person is asked. The
 * step downloads it once into the machine's home and holds it to the digest npm states (`cli/linux-runtime.ts`).
 */
export function npmLinuxRuntimes(options: NpmLinuxRuntimeOptions): LinuxRuntimes {
    return {
        async describe(arch) {
            const name = linuxPackageName(arch);
            const { version } = options;
            let response: Response;

            try {
                response = await options.fetch(`${NPM_REGISTRY}/${name}/${encodeURIComponent(version)}`, { headers: { accept: 'application/json' } });
            } catch {
                throw new ExtensionRefusal(
                    'unavailable',
                    `Ruimte could not reach npm to get Ruimte for Linux ${version}. Check your connection and try again.`
                );
            }

            if (response.status === 404) {
                throw new ExtensionRefusal(
                    'unavailable',
                    `Ruimte ${version} has no Ruimte for Linux on npm, so it cannot put a machine in a container. Update Ruimte and try again.`
                );
            }

            const published = response.ok ? publishedOf(await response.json().catch(() => null)) : null;

            if (published === null) {
                throw new ExtensionRefusal('unavailable', `npm did not say where Ruimte for Linux ${version} is. Try again later.`);
            }

            const root = join(options.home, 'linux-runtimes', `${version}-linux-${arch}`);

            return {
                version,
                folder: join(root, 'package', 'bin'),
                step: {
                    title: `Get Ruimte for Linux ${version} from npm, unless it is here already`,
                    spawn: {
                        command: options.executable,
                        args: [LINUX_RUNTIME_COMMAND, '--tarball', published.tarball, '--integrity', published.integrity, '--into', root]
                    }
                }
            };
        }
    };
}

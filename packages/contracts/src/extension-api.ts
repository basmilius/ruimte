/*
 * The version of the extension API, as `<major>.<minor>`. Pure, with no import that needs zod, so the runtime of an
 * extension's process and the test hosts carry it too.
 */

/*
 * What this Ruimte promises an extension. The minor moves with every release that adds to the API, the major only when
 * an extension built for the old one stops working. Which minor brought which calls is on the changelog of the docs:
 * 1.0 is API 1 as the releases before minors had it.
 */
export const EXTENSION_API_VERSION = '1.1';

/* The `<major>.<minor>` form of a manifest's `api`; the schema takes a bare major beside it, which reads as `.0`. */
export const EXTENSION_API_PATTERN = /^[1-9]\d{0,3}\.(0|[1-9]\d{0,3})$/;

export interface ExtensionApiVersion {
    readonly major: number;
    readonly minor: number;
}

/* The major and minor of a manifest's `api`, or null for a value that is neither a bare major nor `<major>.<minor>`. */
export function extensionApiOf(api: number | string): ExtensionApiVersion | null {
    if (typeof api === 'number') {
        return Number.isInteger(api) && api > 0 ? { major: api, minor: 0 } : null;
    }

    if (!EXTENSION_API_PATTERN.test(api)) {
        return null;
    }

    const [major = '', minor = ''] = api.split('.');

    return { major: Number(major), minor: Number(minor) };
}

/* A manifest's `api` as a person reads it, always with its minor: `1` is `1.0`. */
export function extensionApiText(api: number | string): string {
    const version = extensionApiOf(api);

    return version === null ? String(api) : `${version.major}.${version.minor}`;
}

/* Whether an extension that asks for `api` runs on `ours`: the same major, and a minor at most ours. */
export function supportsExtensionApi(api: number | string, ours: string = EXTENSION_API_VERSION): boolean {
    const asked = extensionApiOf(api);
    const offered = extensionApiOf(ours);

    return asked !== null && offered !== null && asked.major === offered.major && asked.minor <= offered.minor;
}

/* Why an extension that asks for `api` does not run on this Ruimte, in words a person reads in Settings; null when it does. */
export function extensionApiRefusal(api: number | string): string | null {
    return supportsExtensionApi(api)
        ? null
        : `This extension needs version ${extensionApiText(api)} of the extension API, and this Ruimte has ${EXTENSION_API_VERSION}. Update Ruimte, or install a version of the extension made for this one.`;
}

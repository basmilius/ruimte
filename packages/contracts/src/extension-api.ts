/*
 * The version of the extension API, as `<major>.<minor>`. Pure, with no import that needs zod, so the runtime of an
 * extension's process and the test hosts carry it too.
 */

/*
 * What this Ruimte promises an extension. The minor moves with every release that adds to the API, the major only when
 * an extension built for the old one stops working. Which minor brought which calls is on the changelog of the docs.
 */
export const EXTENSION_API_VERSION = '1.0';

/*
 * The `<major>.<minor>` form of a manifest's `api`. The schema takes a bare major beside it, the form of an earlier
 * preview and what `extension.list` sends a client of before minors, but no Ruimte runs a manifest that names one.
 */
export const EXTENSION_API_PATTERN = /^[1-9]\d{0,3}\.(0|[1-9]\d{0,3})$/;

export interface ExtensionApiVersion {
    readonly major: number;
    readonly minor: number;
}

/* The major and minor of a manifest's `api`, or null for a value that is not `<major>.<minor>`, a bare major among them. */
export function extensionApiOf(api: number | string): ExtensionApiVersion | null {
    if (typeof api === 'number' || !EXTENSION_API_PATTERN.test(api)) {
        return null;
    }

    const [major = '', minor = ''] = api.split('.');

    return { major: Number(major), minor: Number(minor) };
}

/* A manifest's `api` as a person reads it. */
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

/*
 * Why a manifest whose `api` is a bare number, such as `1`, is refused at install, link and load: it was built against
 * an earlier preview, whose calls changed shape, so it would load and then fail at its first call instead.
 */
export function earlierApiPreviewRefusal(name: string): string {
    return `${name} is built for an earlier preview of the extension API; rebuild it for ${EXTENSION_API_VERSION} ("api": "${EXTENSION_API_VERSION}" in its manifest.json).`;
}

/* Why an extension that asks for `api` does not run on this Ruimte, in words a person reads in Settings; null when it does. */
export function extensionApiRefusal(api: number | string, name = 'This extension'): string | null {
    if (typeof api === 'number') {
        return earlierApiPreviewRefusal(name);
    }

    return supportsExtensionApi(api)
        ? null
        : `This extension needs version ${extensionApiText(api)} of the extension API, and this Ruimte has ${EXTENSION_API_VERSION}. Update Ruimte, or install a version of the extension made for this one.`;
}

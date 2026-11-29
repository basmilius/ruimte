import type { ExtensionActionName } from './extension-actions.ts';

/*
 * The permission each action of the machine needs. What is not here an extension cannot name. Apart from the schemas,
 * with no import that runs, so the runtimes of an extension's process and its tests carry the same table without zod.
 */
export const EXTENSION_ACTIONS: Readonly<Record<ExtensionActionName, string>> = {
    'launch.list': 'launches.read',
    'launch.read': 'launches.read',
    'launch.start': 'launches.run',
    'launch.restart': 'launches.run',
    'launch.stop': 'launches.run',
    'launch.create': 'launches.write',
    'launch.edit': 'launches.write',
    'routine.list': 'routines.read',
    'routine.run': 'routines.run',
    'routine.pause': 'routines.run',
    'routine.resume': 'routines.run',
    'artifact.list': 'artifacts.read',
    'artifact.read': 'artifacts.read',
    'artifact.publish': 'artifacts.write',
    'browser.inspect': 'browser.control',
    'browser.navigate': 'browser.control',
    'browser.back': 'browser.control',
    'browser.forward': 'browser.control',
    'browser.reload': 'browser.control',
    'browser.screenshot': 'browser.control',
    'device.list': 'devices.control',
    'device.inspect': 'devices.control',
    'device.screenshot': 'devices.control',
    'device.tap': 'devices.control',
    'device.launch': 'devices.control',
    'chat.inspect': 'chats.read'
};

/*
 * Every permission a manifest may ask for, beside `net:<host>`. Each opens something; a name not here opens nothing. One
 * that lets an extension supply something is `<area>.provide`.
 */
export const EXTENSION_PERMISSIONS: readonly string[] = [
    'canvas.write',
    'views.write',
    'artifacts.read',
    'artifacts.write',
    'browser.control',
    'context.read',
    'database.read',
    'devices.control',
    'editor.provide',
    'languages.provide',
    'launches.read',
    'launches.run',
    'launches.write',
    'launches.provide',
    'routines.read',
    'routines.run',
    'problems.provide',
    'machines.provide',
    'notifications.provide',
    'ui.provide',
    'references.provide',
    'commands.provide',
    'projects.read',
    'projects.provide',
    'terminals.read',
    'terminals.write',
    'terminals.provide',
    'files.read',
    'files.write',
    'git.read',
    'chats.read',
    'chats.send',
    'agents.run',
    'agents.start',
    'agents.status',
    'agents.provide',
    'tools.provide',
    'usage.read',
    'clock'
];

/*
 * The names of an earlier `api` that a manifest may still ask for, each with the permission it is now. It opens what the
 * new name opens and Settings shows the new one. The next `api` drops them.
 */
export const EXTENSION_PERMISSION_ALIASES: Readonly<Record<string, string>> = {
    'agents.tools': 'tools.provide',
    'languages.servers': 'languages.provide'
};

/* The name a permission goes by now: the one it stands for when it is an alias, otherwise itself. */
export function extensionPermissionName(permission: string): string {
    return Object.hasOwn(EXTENSION_PERMISSION_ALIASES, permission) ? (EXTENSION_PERMISSION_ALIASES[permission] ?? permission) : permission;
}

/* The permissions a manifest asks for, by the names they go by now, so one asked for under an alias opens the same. */
export function grantedPermissions(permissions: Readonly<Record<string, string>> | undefined): ReadonlySet<string> {
    return new Set(Object.keys(permissions ?? {}).map(extensionPermissionName));
}

/* Whether a manifest asks for a permission, under its name or under an alias of it. */
export function hasExtensionPermission(permissions: Readonly<Record<string, string>> | undefined, permission: string): boolean {
    return Object.keys(permissions ?? {}).some((asked) => extensionPermissionName(asked) === permission);
}

const NET_PREFIX = 'net:';

// A host name, a leading `*.` for its subdomains and a port allowed: nothing a frame's policy would read as more than a source.
const FRAME_HOST = /^(\*\.)?[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*(:\d{1,5})?$/i;

/* The host a `net:` permission lets a frame reach, or null for any other permission and for a host that is no host name. */
export function extensionFrameHost(permission: string): string | null {
    if (!permission.startsWith(NET_PREFIX)) {
        return null;
    }

    const host = permission.slice(NET_PREFIX.length);

    return host.length <= 253 && FRAME_HOST.test(host) ? host : null;
}

/* Whether a permission opens something: one of the list or an alias of one, or `net:` with a host name. */
export function isExtensionPermission(permission: string): boolean {
    return EXTENSION_PERMISSIONS.includes(extensionPermissionName(permission)) || extensionFrameHost(permission) !== null;
}

/* What a manifest asks for that this Ruimte does not know, one line per permission. */
export function extensionPermissionProblems(permissions: Readonly<Record<string, string>> | undefined): string[] {
    return Object.keys(permissions ?? {})
        .filter((permission) => !isExtensionPermission(permission))
        .map((permission) =>
            permission.startsWith(NET_PREFIX)
                ? `${permission} does not name a host; write net:example.com`
                : `${permission} is not a permission this Ruimte knows (${EXTENSION_PERMISSIONS.join(', ')} or net:<host>)`
        );
}

/* The permission an action needs, or null for one an extension cannot name. */
export function extensionActionPermission(action: string): string | null {
    return Object.hasOwn(EXTENSION_ACTIONS, action) ? (EXTENSION_ACTIONS[action as ExtensionActionName] ?? null) : null;
}

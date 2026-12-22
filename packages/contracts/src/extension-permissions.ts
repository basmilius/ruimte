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
    'routine.create': 'routines.write',
    'routine.edit': 'routines.write',
    'artifact.list': 'artifacts.read',
    'artifact.read': 'artifacts.read',
    'artifact.publish': 'artifacts.write',
    'browser.inspect': 'browser.read',
    'browser.navigate': 'browser.control',
    'browser.back': 'browser.control',
    'browser.forward': 'browser.control',
    'browser.reload': 'browser.control',
    'browser.stop': 'browser.control',
    'browser.screenshot': 'browser.read',
    'device.list': 'devices.read',
    'device.inspect': 'devices.read',
    'device.screenshot': 'devices.read',
    'device.record': 'devices.read',
    'device.tap': 'devices.control',
    'device.swipe': 'devices.control',
    'device.button': 'devices.control',
    'device.type': 'devices.control',
    'device.set': 'devices.control',
    'device.open': 'devices.control',
    'device.permission': 'devices.control',
    'device.push': 'devices.control',
    'device.biometric': 'devices.control',
    'device.clipboard': 'devices.control',
    'device.install': 'devices.control',
    'device.media': 'devices.control',
    'device.start': 'devices.control',
    'device.launch': 'devices.control',
    'device.terminate': 'devices.control',
    'database.tables': 'database.read',
    'database.describe': 'database.read',
    'language.diagnostics': 'language.read',
    'language.hover': 'language.read',
    'language.definition': 'language.read',
    'language.references': 'language.read',
    'language.symbols': 'language.read',
    'language.problems': 'language.read',
    'chat.inspect': 'chats.read',
    'worktree.list': 'worktrees.read',
    'worktree.diff': 'worktrees.read'
};

/*
 * Every permission a manifest may ask for, beside `net:<host>`. Each opens something; a name not here opens nothing. One
 * that lets an extension supply something is named after what it supplies: `<point>.provide` for a provider point, the
 * key `provides` lists its ids under, and `tools.provide` and `languageServers.provide` for the two that are no point. An area an extension both reads and drives splits them
 * into `<area>.read` and `<area>.control`, and neither opens the other.
 */
export const EXTENSION_PERMISSIONS: readonly string[] = [
    'canvas.write',
    'views.write',
    'artifacts.read',
    'artifacts.write',
    'browser.read',
    'browser.control',
    'context.read',
    'database.read',
    'devices.read',
    'devices.control',
    'editorDecorations.provide',
    'language.read',
    'languages.provide',
    'languageServers.provide',
    'launches.read',
    'launches.run',
    'launches.write',
    'launchSources.provide',
    'routines.read',
    'routines.run',
    'routines.write',
    'problemSources.provide',
    'machineSources.provide',
    'notificationChannels.provide',
    'notifications.send',
    'uiSources.provide',
    'references.provide',
    'slashCommands.provide',
    'projects.read',
    'projectSettings.provide',
    'terminals.read',
    'terminals.control',
    'terminalProfiles.provide',
    'files.read',
    'files.write',
    'git.read',
    'git.write',
    'worktrees.read',
    'worktrees.write',
    'editor.read',
    'chats.read',
    'chats.send',
    'chats.control',
    'agents.run',
    'agents.start',
    'agents.status',
    'agentProviders.provide',
    'tools.provide',
    'processes.read',
    'usage.read',
    'clock'
];

/*
 * Names an earlier preview of `api` 1 had, each with the permission that took its place. None opens anything; they are
 * here so the refusal of a manifest that still asks for one names what to ask for instead.
 */
export const RENAMED_EXTENSION_PERMISSIONS: Readonly<Record<string, string>> = {
    'agents.tools': 'tools.provide',
    'languages.servers': 'languageServers.provide',
    'commands.provide': 'slashCommands.provide',
    'projects.provide': 'projectSettings.provide',
    'terminals.write': 'terminals.control',
    'terminals.provide': 'terminalProfiles.provide',
    'launches.provide': 'launchSources.provide',
    'problems.provide': 'problemSources.provide',
    'machines.provide': 'machineSources.provide',
    'notifications.provide': 'notificationChannels.provide',
    'ui.provide': 'uiSources.provide',
    'agents.provide': 'agentProviders.provide',
    'editor.provide': 'editorDecorations.provide'
};

/* Whether a manifest asks for a permission. */
export function hasExtensionPermission(permissions: Readonly<Record<string, string>> | undefined, permission: string): boolean {
    return Object.hasOwn(permissions ?? {}, permission);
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

/* Whether a permission opens something: one of the list, or `net:` with a host name. */
export function isExtensionPermission(permission: string): boolean {
    return EXTENSION_PERMISSIONS.includes(permission) || extensionFrameHost(permission) !== null;
}

function permissionProblem(permission: string): string {
    if (permission.startsWith(NET_PREFIX)) {
        return `${permission} does not name a host; write net:example.com`;
    }

    const renamed = Object.hasOwn(RENAMED_EXTENSION_PERMISSIONS, permission) ? RENAMED_EXTENSION_PERMISSIONS[permission] : undefined;

    if (renamed !== undefined) {
        return `${permission} is called ${renamed} now; ask for ${renamed} instead`;
    }

    return `${permission} is not a permission this Ruimte knows (${EXTENSION_PERMISSIONS.join(', ')} or net:<host>)`;
}

/* What a manifest asks for that this Ruimte does not know, one line per permission. */
export function extensionPermissionProblems(permissions: Readonly<Record<string, string>> | undefined): string[] {
    return Object.keys(permissions ?? {})
        .filter((permission) => !isExtensionPermission(permission))
        .map(permissionProblem);
}

/* The permission an action needs, or null for one an extension cannot name. */
export function extensionActionPermission(action: string): string | null {
    return Object.hasOwn(EXTENSION_ACTIONS, action) ? (EXTENSION_ACTIONS[action as ExtensionActionName] ?? null) : null;
}

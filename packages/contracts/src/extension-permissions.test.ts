import { expect, test } from 'bun:test';
import { EXTENSION_CLIENT_PERMISSIONS, EXTENSION_SERVER_PERMISSIONS } from './extension-client.ts';
import {
    EXTENSION_ACTIONS,
    EXTENSION_PERMISSIONS,
    extensionFrameHost,
    extensionPermissionProblems,
    hasExtensionPermission,
    isExtensionPermission,
    RENAMED_EXTENSION_PERMISSIONS
} from './extension-permissions.ts';
import { EXTENSION_POINTS } from './extension-providers.ts';

test('every permission a call, an action or a point needs is one a manifest may ask for', () => {
    const needed = new Set([
        ...Object.values(EXTENSION_CLIENT_PERMISSIONS),
        ...Object.values(EXTENSION_SERVER_PERMISSIONS),
        ...Object.values(EXTENSION_ACTIONS),
        ...Object.values(EXTENSION_POINTS).map((point) => point.permission)
    ]);

    expect([...needed].filter((permission) => !EXTENSION_PERMISSIONS.includes(permission))).toEqual([]);
});

test('every permission that lets an extension supply something is <area>.provide', () => {
    expect(Object.values(EXTENSION_POINTS).filter((point) => !point.permission.endsWith('.provide'))).toEqual([]);
});

test('an area an extension reads and drives splits the two, and the reading actions take the read permission', () => {
    const controls = EXTENSION_PERMISSIONS.filter((permission) => permission.endsWith('.control'));
    const reading = Object.entries(EXTENSION_ACTIONS).filter(([action]) => /\.(list|inspect|screenshot)$/.test(action));

    expect(controls.filter((permission) => !EXTENSION_PERMISSIONS.includes(permission.replace(/\.control$/, '.read')))).toEqual([]);
    expect(reading.filter(([, permission]) => permission.endsWith('.control'))).toEqual([]);
});

test('a renamed permission opens nothing, and its refusal names the one that took its place', () => {
    expect(Object.values(RENAMED_EXTENSION_PERMISSIONS).filter((permission) => !EXTENSION_PERMISSIONS.includes(permission))).toEqual([]);
    expect(Object.keys(RENAMED_EXTENSION_PERMISSIONS).filter((old) => isExtensionPermission(old))).toEqual([]);
    expect(extensionPermissionProblems({ 'agents.tools': 'Offers a tool', 'languages.servers': 'Adds a server' })).toEqual([
        'agents.tools is called tools.provide now; ask for tools.provide instead',
        'languages.servers is called languageServers.provide now; ask for languageServers.provide instead'
    ]);
    expect(hasExtensionPermission({ 'languages.servers': 'Adds a server' }, 'languageServers.provide')).toBe(false);
    expect(hasExtensionPermission({ 'languageServers.provide': 'Adds a server' }, 'languageServers.provide')).toBe(true);
});

test('a net: permission names a host name and nothing a policy reads as more', () => {
    expect(extensionFrameHost('net:api.example.com')).toBe('api.example.com');
    expect(extensionFrameHost('net:*.example.com')).toBe('*.example.com');
    expect(extensionFrameHost('net:localhost:8080')).toBe('localhost:8080');
    expect(extensionFrameHost('net:a.com; frame-src https:')).toBeNull();
    expect(extensionFrameHost('net:a.com https://b.com')).toBeNull();
    expect(extensionFrameHost('net:https://a.com')).toBeNull();
    expect(extensionFrameHost('net:')).toBeNull();
    expect(extensionFrameHost('files.read')).toBeNull();
});

test('a manifest is told which of its permissions this Ruimte does not know', () => {
    expect(isExtensionPermission('chats.send')).toBe(true);
    expect(isExtensionPermission('chat.send')).toBe(false);
    expect(extensionPermissionProblems({ 'files.read': 'Reads', 'chat.send': 'Sends', 'net:a.com;': 'Calls' })).toEqual([
        expect.stringContaining('chat.send is not a permission this Ruimte knows ('),
        'net:a.com; does not name a host; write net:example.com'
    ]);
    expect(extensionPermissionProblems(undefined)).toEqual([]);
});

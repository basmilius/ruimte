import { expect, test } from 'bun:test';
import { EXTENSION_CLIENT_PERMISSIONS, EXTENSION_SERVER_PERMISSIONS } from './extension-client.ts';
import {
    EXTENSION_ACTIONS,
    EXTENSION_PERMISSION_ALIASES,
    EXTENSION_PERMISSIONS,
    extensionFrameHost,
    extensionPermissionName,
    extensionPermissionProblems,
    grantedPermissions,
    hasExtensionPermission,
    isExtensionPermission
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
    expect(Object.values(EXTENSION_PERMISSION_ALIASES).filter((permission) => !permission.endsWith('.provide'))).toEqual([]);
});

test('an alias of an earlier api opens what its new name opens, and goes by that name', () => {
    expect(Object.values(EXTENSION_PERMISSION_ALIASES).filter((permission) => !EXTENSION_PERMISSIONS.includes(permission))).toEqual([]);
    expect(Object.keys(EXTENSION_PERMISSION_ALIASES).filter((alias) => EXTENSION_PERMISSIONS.includes(alias))).toEqual([]);
    expect(extensionPermissionName('agents.tools')).toBe('tools.provide');
    expect(extensionPermissionName('files.read')).toBe('files.read');
    expect(isExtensionPermission('languages.servers')).toBe(true);
    expect(extensionPermissionProblems({ 'agents.tools': 'Offers a tool', 'languages.servers': 'Adds a server' })).toEqual([]);
    expect([...grantedPermissions({ 'agents.tools': 'Offers a tool', 'files.read': 'Reads' })]).toEqual(['tools.provide', 'files.read']);
    expect(hasExtensionPermission({ 'languages.servers': 'Adds a server' }, 'languages.provide')).toBe(true);
    expect(hasExtensionPermission({ 'languages.servers': 'Adds a server' }, 'languages.servers')).toBe(false);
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
        `chat.send is not a permission this Ruimte knows (${EXTENSION_PERMISSIONS.join(', ')} or net:<host>)`,
        'net:a.com; does not name a host; write net:example.com'
    ]);
    expect(extensionPermissionProblems(undefined)).toEqual([]);
});

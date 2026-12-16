import { describe, expect, test } from 'bun:test';
import { EXTENSION_PERMISSIONS, extensionPermissionProblems } from './extension-permissions.ts';
import {
    allowsProposed,
    EXTENSION_POINTS,
    EXTENSION_PROPOSED_CONTRACTS,
    EXTENSION_PROPOSED_PARTS,
    extensionPointOf,
    extensionPointRefusal,
    extensionProvidesProblems,
    HOST_PROVIDER_KINDS,
    needsHost,
    projectSettingKey,
    proposedPackWarning,
    proposedPartRefusal,
    proposedPartsOf,
    proposedRefusal,
    proposedSlotRefusal,
    providedIds
} from './extension-providers.ts';

const HARBOR = {
    id: 'dev.harbor',
    permissions: { 'terminalProfiles.provide': 'Adds a shell' },
    provides: { terminalProfiles: ['service-shell'] },
    proposed: ['terminalProfiles']
};

describe('the points', () => {
    test('each take a permission a manifest may ask for', () => {
        expect(Object.values(EXTENSION_POINTS).filter((point) => !EXTENSION_PERMISSIONS.includes(point.permission))).toEqual([]);
    });

    test('each take the permission named after the point', () => {
        expect(Object.entries(EXTENSION_POINTS).filter(([kind, point]) => point.permission !== `${kind}.provide`)).toEqual([]);
    });

    test('refuse a permission named after an area as it was before, naming the one to ask for', () => {
        expect(extensionPermissionProblems({ 'problems.provide': 'Lists' })).toEqual([
            'problems.provide is called problemSources.provide now; ask for problemSources.provide instead'
        ]);
    });

    test('are a proposed part while they are proposed, beside the contracts that are no point', () => {
        expect(EXTENSION_PROPOSED_PARTS).toEqual([
            ...Object.keys(EXTENSION_POINTS).filter((kind) => EXTENSION_POINTS[kind]?.proposed),
            ...Object.keys(EXTENSION_PROPOSED_CONTRACTS)
        ]);
        expect(EXTENSION_PROPOSED_PARTS).toContain('terminalProfiles');
        expect(EXTENSION_PROPOSED_PARTS).toContain('viewAccessory');
        expect(EXTENSION_PROPOSED_PARTS).not.toContain('projectSettings');
    });

    test('are found by the define function of their own side only', () => {
        expect(extensionPointOf('client', 'defineLanguage')?.kind).toBe('languages');
        expect(extensionPointOf('server', 'defineLanguage')).toBeNull();
        expect(extensionPointOf('server', 'defineReference')?.kind).toBe('references');
        expect(extensionPointOf('client', 'defineReference')).toBeNull();
    });
});

describe('a point of the client', () => {
    const LINTEL = {
        id: 'dev.lintel',
        permissions: { 'languages.provide': 'Colors its files' },
        provides: { languages: ['lintel'] },
        proposed: ['languages']
    };

    test('is held to its permission, its name under proposed and its ids like one of server/', () => {
        expect(extensionProvidesProblems(LINTEL)).toEqual([]);
        expect(extensionProvidesProblems({ provides: LINTEL.provides, proposed: ['languages'] })).toEqual([
            'provides.languages needs the permission languages.provide'
        ]);
        expect(extensionPointRefusal(LINTEL, 'client', 'defineLanguage', 'lintel', true)).toBeNull();
        expect(extensionPointRefusal(LINTEL, 'client', 'defineLanguage', 'other', true)).toBe(
            'defineLanguage got other, which manifest.json does not list under provides.languages'
        );
        expect(extensionPointRefusal({ ...LINTEL, proposed: [] }, 'client', 'defineLanguage', 'lintel', true)).toBe(
            'defineLanguage is still proposed; name languages under proposed in manifest.json'
        );
        expect(extensionPointRefusal(LINTEL, 'client', 'defineLanguage', 'lintel', false)).toBe(
            'defineLanguage is still proposed, which an installed extension cannot use'
        );
    });

    test('works only once the manifest names it, and never for an extension a person installed', () => {
        expect(proposedPartRefusal({ proposed: ['editorDecorations'] }, 'editorDecorations', true)).toBeNull();
        expect(proposedPartRefusal({}, 'editorDecorations', true)).toBe(
            'defineEditorDecoration is still proposed; name editorDecorations under proposed in manifest.json'
        );
        expect(proposedPartRefusal({ proposed: ['editorDecorations'] }, 'editorDecorations', false)).toBe(
            'defineEditorDecoration is still proposed, which an installed extension cannot use'
        );
        expect(proposedPartRefusal({}, 'machineSources', false)).toBeNull();
        expect(proposedPartRefusal({}, 'projectSettings', false)).toBeNull();
    });

    test('holds a surface in a proposed slot as it holds a point', () => {
        expect(proposedSlotRefusal({}, { viewAccessory: true }, true)).toBe(
            'The viewAccessory slot is still proposed; name viewAccessory under proposed in manifest.json'
        );
        expect(proposedSlotRefusal({ proposed: ['viewAccessory'] }, { viewAccessory: true }, true)).toBeNull();
        expect(proposedSlotRefusal({ proposed: ['viewAccessory'] }, { viewAccessory: true }, false)).toBe(
            'The viewAccessory slot is still proposed, which an installed extension cannot use'
        );
        expect(proposedSlotRefusal({}, { canvasMenu: true }, false)).toBeNull();
        expect(extensionProvidesProblems({ proposed: ['viewAccessory', 'canvasFloors'] })).toEqual([]);
        expect(proposedRefusal({ proposed: ['canvasFloors'] }, 'installed')).toContain('(canvasFloors)');
    });

    test('keeps the setting of a project under a key of its own in what the extension stores on the machine', () => {
        expect(projectSettingKey('project-1', 'service')).toBe('project:project-1:setting.service');
    });
});

describe('what a manifest provides', () => {
    test('holds together with its permission and its name under proposed', () => {
        expect(extensionProvidesProblems(HARBOR)).toEqual([]);
        expect(extensionProvidesProblems({})).toEqual([]);
    });

    test('is told of a kind and a proposed part this Ruimte does not know, a missing permission and a part it did not name', () => {
        expect(extensionProvidesProblems({ provides: { machines: ['devcontainer'] }, proposed: ['machines'] })).toEqual([
            `machines is not a proposed part this Ruimte knows (${EXTENSION_PROPOSED_PARTS.join(', ')})`,
            `provides.machines is not something this Ruimte takes from an extension (${Object.keys(EXTENSION_POINTS).join(', ')})`
        ]);
        expect(extensionProvidesProblems({ provides: HARBOR.provides })).toEqual([
            'provides.terminalProfiles needs the permission terminalProfiles.provide',
            'provides.terminalProfiles is still proposed; name terminalProfiles under proposed'
        ]);
    });
});

describe('a proposed part', () => {
    test('works under a dev link, as a development extension and as a built-in, and for nothing a person installed', () => {
        expect(['dev-link', 'development', 'built-in', 'installed', 'elsewhere', undefined].map(allowsProposed)).toEqual([
            true,
            true,
            true,
            false,
            false,
            false
        ]);
    });

    test('keeps an extension that names or uses one from running where it does not work, in words a person reads', () => {
        const reason =
            'This extension uses a part of Ruimte that is not final yet (terminalProfiles). It works while its author develops it, and an installed extension cannot use it.';

        expect(proposedRefusal(HARBOR, 'installed')).toBe(reason);
        expect(proposedRefusal({ proposed: ['terminalProfiles'] }, 'installed')).toBe(reason);
        expect(proposedRefusal({ provides: HARBOR.provides }, undefined)).toBe(reason);
        expect(proposedRefusal(HARBOR, 'dev-link')).toBeNull();
        expect(proposedRefusal(HARBOR, 'built-in')).toBeNull();
        expect(proposedRefusal({ permissions: { 'files.read': 'Reads' } }, 'installed')).toBeNull();
    });

    test('is what pack and publish warn of', () => {
        expect(proposedPartsOf(HARBOR)).toEqual(['terminalProfiles']);
        expect(proposedPackWarning(HARBOR)).toBe(
            'dev.harbor uses proposed parts (terminalProfiles). They work under ruimte extension dev, and an install from the store or of this pack is refused.'
        );
        expect(proposedPackWarning({ id: 'acme.plain' })).toBeNull();
    });

    test('is registered only by a manifest that names it, lists the id and came a way it works for', () => {
        expect(extensionPointRefusal(HARBOR, 'server', 'defineTerminalProfile', 'service-shell', true)).toBeNull();
        expect(extensionPointRefusal({ ...HARBOR, proposed: [] }, 'server', 'defineTerminalProfile', 'service-shell', true)).toBe(
            'defineTerminalProfile is still proposed; name terminalProfiles under proposed in manifest.json'
        );
        expect(extensionPointRefusal(HARBOR, 'server', 'defineTerminalProfile', 'service-shell', false)).toBe(
            'defineTerminalProfile is still proposed, which an installed extension cannot use'
        );
        expect(extensionPointRefusal(HARBOR, 'server', 'defineTerminalProfile', 'another', true)).toBe(
            'defineTerminalProfile got another, which manifest.json does not list under provides.terminalProfiles'
        );
        expect(extensionPointRefusal(HARBOR, 'server', 'defineNothing', 'service-shell', true)).toBe(
            'defineNothing registers nothing this Ruimte takes from an extension'
        );
    });

    test('supplies its ids only with the permission, named as proposed, where a proposed part works', () => {
        expect(providedIds(HARBOR, 'terminalProfiles', true)).toEqual(['service-shell']);
        expect(providedIds(HARBOR, 'terminalProfiles', false)).toEqual([]);
        expect(providedIds({ ...HARBOR, permissions: {} }, 'terminalProfiles', true)).toEqual([]);
        expect(providedIds({ ...HARBOR, proposed: [] }, 'terminalProfiles', true)).toEqual([]);
        expect(providedIds(HARBOR, 'machines', true)).toEqual([]);
    });
});

describe('a host on the computer of the app', () => {
    const SOURCE = {
        id: 'acme.machines',
        permissions: { 'machineSources.provide': 'Starts machines' },
        provides: { machineSources: ['boxes'] }
    };

    test('is needed for a machine source wherever it came from, since machine sources left the proposed tier', () => {
        expect(HOST_PROVIDER_KINDS.every((kind) => EXTENSION_POINTS[kind]?.side === 'server')).toBe(true);
        expect(needsHost(SOURCE, true)).toBe(true);
        expect(needsHost(SOURCE, false)).toBe(true);
        expect(proposedPartsOf({ ...SOURCE, proposed: ['machineSources'] })).toEqual([]);
        expect(extensionProvidesProblems({ ...SOURCE, proposed: ['machineSources'] })).toEqual([]);
        expect(needsHost({ ...SOURCE, permissions: {} }, true)).toBe(false);
        expect(needsHost(HARBOR, true)).toBe(false);
        expect(needsHost({ id: 'acme.plain' }, true)).toBe(false);
    });
});

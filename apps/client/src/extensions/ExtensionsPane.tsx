import { Button, ContextMenu, EmptyState, Icon, messageOf, Pill, SectionLabel, Switch } from '@adecore/ui';
import { ConfirmDialog, MasterDetail, MasterItem, SettingsRow } from '@adecore/ui/settings';
import { isExtensionPermission } from '@ruimte/contracts';
import type { InstalledClientExtension } from '@ruimte/desktop-bridge';
import i18next from 'i18next';
import { FileUp, HardDrive, Store, Trash, type LucideIcon } from 'lucide-react';
import { createElement, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { desktop } from '@/desktop/bridge';
import { readDisabled } from '@/extensions/built-ins';
import { ExtensionTile } from '@/extensions/ExtensionTile';
import { useInstalledExtensions, type ExtensionsState, type MachineBuiltInEntry } from '@/extensions/installed';
import { extensionIconUrl, syncExtensions } from '@/extensions/loader';
import { previewHere, storeEntryHere, useManifestHere } from '@/extensions/manifest-words';
import { extensionsInSafeMode } from '@/extensions/safe-mode';
import { SchemaSettings } from '@/extensions/SchemaSettings';
import {
    installFromStore,
    installPack,
    readPack,
    readStore,
    removeExtension,
    setExtensionEnabled,
    storeIconUrl,
    storeIsOpen,
    type ExtensionStoreEntry,
    type MachineChange,
    type PackInstall,
    type PackPreview,
    type StoreAnswer
} from '@/extensions/store';
import { SettingsSearchField, SettingsSection } from '@/machines/SettingsSection';
import { useContributions } from '@/state/extension-registry';
import { hasQuietHost } from '@/state/local-machine';
import { useToasts } from '@/state/toasts';
import { IS_STATION } from '@/station';
import { orNull } from '@/transport-api/transport';
import { startHostLink } from '@/transport/host-transport';

const BROWSE = 'browse';
const DISK = 'disk';
const DETAIL = 'flex min-w-0 flex-col gap-5';
const LIST_ROW_TILE = 20;
const HEADER_TILE = 48;

/* Only a refusal says the part for the machine takes its owner; any other failure says what went wrong. */
function showMachineInstall({ onMachine, machineFailure }: PackInstall, name: string): void {
    if (machineFailure !== null) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('settings:extensions.machineFailed', { name }), description: machineFailure });
    } else if (!onMachine) {
        useToasts.getState().show({ kind: 'success', title: i18next.t('settings:extensions.notOnMachine', { name }) });
    }
}

function showMachineKept({ machineFailure }: MachineChange, name: string): void {
    if (machineFailure !== null) {
        useToasts.getState().show({ kind: 'error', title: i18next.t('settings:extensions.machineKept', { name }), description: machineFailure });
    }
}

function setInstalledEnabled(id: string, name: string, enabled: boolean): void {
    void setExtensionEnabled(id, enabled).then(
        (change) => showMachineKept(change, name),
        (e: unknown) => useToasts.getState().show({ kind: 'error', title: i18next.t('settings:extensions.changeFailed', { name }), description: messageOf(e) })
    );
}

function removeInstalled(id: string, name: string, onRemoved: () => void): void {
    void removeExtension(id).then(
        (change) => {
            showMachineKept(change, name);
            onRemoved();
        },
        (e: unknown) => useToasts.getState().show({ kind: 'error', title: i18next.t('settings:extensions.removeFailed', { name }), description: messageOf(e) })
    );
}

/* Above the cards, since a card only holds rows and text in it would run into its edges. */
function ExtensionHeader({
    icon,
    color,
    name,
    meta,
    badge,
    description
}: {
    icon: string | LucideIcon | null | undefined;
    color: string | undefined;
    name: string;
    meta: readonly (string | undefined)[];
    badge?: string | undefined;
    description: string | undefined;
}) {
    return (
        <header className="flex min-w-0 items-start gap-3">
            <ExtensionTile icon={icon} color={color} size={HEADER_TILE} />
            <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-2">
                    <h3 className="text-sm font-medium text-text">{name}</h3>
                    {badge !== undefined && <Pill>{badge}</Pill>}
                </div>
                <p className="text-xs text-text-muted">{meta.filter(Boolean).join(', ')}</p>
                {description !== undefined && <p className="mt-1 text-sm text-text-muted">{description}</p>}
            </div>
        </header>
    );
}

function PermissionsSection({ permissions }: { permissions: Readonly<Record<string, string>> | undefined }) {
    const { t } = useTranslation('settings');
    // One that opens nothing is no permission to a person, whatever an older pack asked for.
    const entries = Object.entries(permissions ?? {}).filter(([permission]) => isExtensionPermission(permission));

    return (
        <SettingsSection title={t('extensions.permissions')}>
            {entries.length === 0 ? (
                <SettingsRow label={t('extensions.noPermissions')} control={null} />
            ) : (
                entries.map(([permission, reason]) => <SettingsRow key={permission} label={reason} description={permission} control={null} />)
            )}
        </SettingsSection>
    );
}

/* A pack a person picked, shown as the store shows an entry: what it is and what it asks for, before it runs. A pack
   with the id of an installed extension takes over its data and secrets, so it says so, and asks again when another
   publisher made it. */
function FileDetail({ preview, onShown, onBack }: { preview: PackPreview; onShown: (id: string) => void; onBack: () => void }) {
    const { t } = useTranslation('settings');
    const manifest = previewHere(preview);
    const replaces = useInstalledExtensions((state) => state.installed.find((entry) => entry.manifest.id === manifest.id));
    const [confirming, setConfirming] = useState(false);
    const otherPublisher = replaces !== undefined && replaces.manifest.publisher !== manifest.publisher;
    const unknownPublisher = t('extensions.unknownPublisher');

    const install = async (): Promise<void> => {
        try {
            showMachineInstall(await installPack(preview.bytes), manifest.name);
            onShown(manifest.id);
        } catch (e) {
            useToasts.getState().show({ kind: 'error', title: t('extensions.installFailed', { name: manifest.name }), description: String(e) });
        }
    };

    return (
        <div className={DETAIL}>
            <ExtensionHeader
                icon={preview.icon}
                color={manifest.color}
                name={manifest.name}
                meta={[manifest.id, manifest.publisher, manifest.version]}
                description={manifest.description}
            />
            {replaces !== undefined && (
                <p className="text-sm text-text">{t('extensions.fromFileUpdates', { name: replaces.manifest.name, version: manifest.version })}</p>
            )}
            <PermissionsSection permissions={manifest.permissions} />
            <p className="text-sm text-text-muted">{t('extensions.fromFileTrust')}</p>
            <div className="flex gap-2">
                <Button variant="primary" onClick={() => (otherPublisher ? setConfirming(true) : void install())}>
                    {t('extensions.install')}
                </Button>
                <Button onClick={onBack}>{t('extensions.back')}</Button>
            </div>
            {replaces !== undefined && (
                <ConfirmDialog
                    open={confirming}
                    onOpenChange={setConfirming}
                    title={t('extensions.otherPublisher.title', { name: replaces.manifest.name })}
                    description={t('extensions.otherPublisher.description', {
                        name: replaces.manifest.name,
                        installed: replaces.manifest.publisher ?? unknownPublisher,
                        publisher: manifest.publisher ?? unknownPublisher
                    })}
                    confirmLabel={t('extensions.otherPublisher.action')}
                    onConfirm={install}
                />
            )}
        </div>
    );
}

/* The store, or until its key ships, a page that says it opens soon. */
function BrowseDetail({ onShown }: { onShown: (id: string) => void }) {
    const { t } = useTranslation('settings');

    if (!storeIsOpen()) {
        return (
            <EmptyState icon={Store} title={t('extensions.storeSoon')} className="min-h-80">
                {t('extensions.storeSoonBody')}
            </EmptyState>
        );
    }

    return <StoreDetail onShown={onShown} />;
}

/* A pack from a file: one an author sent, or one the store has not reviewed yet. */
/*
 * Without a machine of its own, what an extension runs on this computer runs on the quiet machine, which starts only
 * for an extension that needs it. An author who develops one against it starts it here first.
 */
function HostMachineSection() {
    const { t } = useTranslation('settings');
    const [running, setRunning] = useState<boolean | null>(null);
    const [failure, setFailure] = useState<string | null>(null);

    useEffect(() => {
        void orNull('desktop', desktop()?.host?.connection() ?? Promise.resolve(null)).then((connection) => setRunning(connection !== null));
    }, []);

    return (
        <SettingsSection>
            <SettingsRow
                label={t('extensions.host.label')}
                description={
                    failure === null ? (
                        t(running === true ? 'extensions.host.running' : 'extensions.host.description')
                    ) : (
                        <span className="break-words text-status-error" role="alert">
                            {failure}
                        </span>
                    )
                }
                control={
                    running === false ? (
                        <Button
                            onClick={() => {
                                setFailure(null);
                                startHostLink().then(
                                    () => setRunning(true),
                                    (e: unknown) => setFailure(messageOf(e))
                                );
                            }}
                        >
                            {t('extensions.host.start')}
                        </Button>
                    ) : null
                }
            />
        </SettingsSection>
    );
}

function DiskDetail({ onShown }: { onShown: (id: string) => void }) {
    const { t } = useTranslation('settings');
    const input = useRef<HTMLInputElement>(null);
    const [preview, setPreview] = useState<PackPreview | null>(null);

    if (preview !== null) {
        return <FileDetail preview={preview} onShown={onShown} onBack={() => setPreview(null)} />;
    }

    return (
        <>
            <EmptyState
                icon={HardDrive}
                title={t('extensions.fromDisk')}
                className="min-h-80"
                action={
                    <Button onClick={() => input.current?.click()}>
                        <Icon icon={FileUp} size={14} />
                        {t('extensions.chooseFile')}
                    </Button>
                }
            >
                {t('extensions.fromDiskBody')}
            </EmptyState>
            {hasQuietHost() && <HostMachineSection />}
            <input
                ref={input}
                type="file"
                accept=".rex"
                hidden
                aria-label={t('extensions.chooseFile')}
                onChange={(event) => {
                    const file = event.target.files?.[0];

                    event.target.value = '';

                    if (file !== undefined) {
                        void readPack(file).then(setPreview, (e: unknown) =>
                            useToasts.getState().show({ kind: 'error', title: t('extensions.fromFileUnreadable'), description: String(e) })
                        );
                    }
                }}
            />
        </>
    );
}

function StoreDetail({ onShown }: { onShown: (id: string) => void }) {
    const { t } = useTranslation('settings');
    const [answer, setAnswer] = useState<StoreAnswer | null>(null);
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState<ExtensionStoreEntry | null>(null);

    useEffect(() => {
        void readStore().then(setAnswer);
    }, []);

    if (answer === null || answer.kind === 'closed') {
        return null;
    }

    if (answer.kind === 'unavailable') {
        return <p className="text-sm text-text-muted">{t('extensions.storeUnavailable')}</p>;
    }

    if (open !== null) {
        const said = storeEntryHere(open);

        return (
            <div className={DETAIL}>
                <ExtensionHeader
                    icon={storeIconUrl(open)}
                    color={open.color}
                    name={open.name}
                    meta={[open.publisher, open.version, open.reviewedAt && t('extensions.reviewed', { date: open.reviewedAt })]}
                    description={said.description}
                />
                <PermissionsSection permissions={said.permissions} />
                <p className="text-sm text-text-muted">{t('extensions.trust')}</p>
                <div className="flex gap-2">
                    <Button
                        variant="primary"
                        onClick={() => {
                            void installFromStore(open).then(
                                (result) => {
                                    showMachineInstall(result, open.name);
                                    onShown(open.id);
                                },
                                (e: unknown) =>
                                    useToasts
                                        .getState()
                                        .show({ kind: 'error', title: t('extensions.installFailed', { name: open.name }), description: String(e) })
                            );
                        }}
                    >
                        {t('extensions.install')}
                    </Button>
                    <Button onClick={() => setOpen(null)}>{t('extensions.back')}</Button>
                </div>
            </div>
        );
    }

    const shown = answer.entries
        .map(storeEntryHere)
        .filter((entry) => `${entry.name} ${entry.description ?? ''} ${entry.category ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));

    return (
        <div className={DETAIL}>
            <h3 className="text-sm font-medium text-text">{t('extensions.store')}</h3>
            <SettingsSearchField value={query} onChange={setQuery} label={t('extensions.search')} clearLabel={t('extensions.clearSearch')} />
            <ul className="flex flex-col gap-2">
                {shown.map((entry) => (
                    <li key={entry.id}>
                        <button
                            type="button"
                            className="flex w-full items-start gap-3 rounded-lg border border-border p-3 text-left hover:bg-surface-hover"
                            onClick={() => setOpen(entry)}
                        >
                            <ExtensionTile icon={storeIconUrl(entry)} color={entry.color} size={LIST_ROW_TILE * 2} />
                            <span className="min-w-0">
                                <span className="block text-sm font-medium">{entry.name}</span>
                                <span className="block text-xs text-text-muted">{entry.publisher ?? entry.id}</span>
                                {entry.description !== undefined && <span className="mt-1 block text-sm text-text-muted">{entry.description}</span>}
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/*
 * A built-in is one id across the client and the machine: the client runs its `client/`, the machine its `server/`. A
 * switch turns off both parts, the machine's on the machine that listed it.
 */
function BuiltInDetail({ id }: { id: string }) {
    const { t } = useTranslation('settings');
    const entry = useContributions((state) => state.builtIns.find((each) => each.id === id));
    const onMachine = useInstalledExtensions((state) => machineBuiltInsIn(state).find((each) => each.manifest.id === id));
    const failure = useInstalledExtensions((state) => state.failures[id]);
    const [enabled, setEnabled] = useState(() => (entry === undefined ? (onMachine?.enabled ?? true) : !readDisabled().includes(id)));
    const own = useManifestHere(entry);
    const manifest = own ?? onMachine?.manifest;

    if (manifest === undefined) {
        return null;
    }

    return (
        <div className={DETAIL}>
            <ExtensionHeader
                icon={entry?.icon}
                color={manifest.color}
                name={manifest.name}
                meta={[manifest.publisher, manifest.version]}
                badge={t('extensions.builtIn')}
                description={manifest.description}
            />
            {failure !== undefined && <p className="text-sm text-status-error">{failure}</p>}
            <SettingsSection>
                <SettingsRow
                    label={t('extensions.enabled')}
                    control={
                        <Switch
                            checked={enabled}
                            label={t('extensions.enabled')}
                            onCheckedChange={(next) => {
                                entry?.setEnabled(next);
                                setEnabled(next);

                                if (onMachine !== undefined) {
                                    void setExtensionEnabled(id, next).then(({ machineFailure }) => {
                                        if (machineFailure !== null) {
                                            useToasts.getState().show({
                                                kind: 'error',
                                                title: t('extensions.machineKept', { name: manifest.name }),
                                                description: machineFailure
                                            });
                                        }
                                    });
                                }
                            }}
                        />
                    }
                />
            </SettingsSection>
        </div>
    );
}

/*
 * The built-ins of the machine on this computer: what it listed, and on Station what the machine in front lists as one.
 * Each is the machine's word, never the manifest's.
 */
function machineBuiltInsIn(state: ExtensionsState): MachineBuiltInEntry[] {
    const listed = state.installed.filter((entry) => !entry.dev && state.provenance?.[entry.manifest.id] === 'built-in');

    return [
        ...(state.machineBuiltIns ?? []),
        ...listed.filter((entry) => !(state.machineBuiltIns ?? []).some((each) => each.manifest.id === entry.manifest.id))
    ];
}

/* One of Ruimte's own development extensions, which only the machine says: its manifest could claim anything. */
function isTestExtension(state: ExtensionsState, id: string): boolean {
    return state.provenance?.[id] === 'development';
}

function InstalledDetail({ id, onRemoved }: { id: string; onRemoved: () => void }) {
    const { t } = useTranslation('settings');
    const entry = useInstalledExtensions((state) => state.installed.find((each) => each.manifest.id === id));
    const failure = useInstalledExtensions((state) => state.failures[id]);
    const test = useInstalledExtensions((state) => isTestExtension(state, id));
    const settings = useContributions((state) => state.extensionSettings.find((each) => each.id === id));

    const manifest = useManifestHere(entry);

    if (entry === undefined || manifest === undefined) {
        return null;
    }

    return (
        <div className={DETAIL}>
            {/* Ruimte's own: an extension draws only below this, so it cannot hide the way out. */}
            <ExtensionHeader
                icon={extensionIconUrl(entry)}
                color={manifest.color}
                name={manifest.name}
                meta={[manifest.publisher, manifest.version]}
                badge={
                    test
                        ? t('extensions.testExtension')
                        : entry.dev
                          ? t('extensions.development')
                          : entry.fromStore === true
                            ? undefined
                            : t('extensions.fromDiskBadge')
                }
                description={manifest.description}
            />
            {failure !== undefined && <p className="text-sm text-status-error">{failure}</p>}
            <SettingsSection>
                <SettingsRow
                    label={t('extensions.enabled')}
                    control={
                        <Switch
                            checked={entry.enabled}
                            // A link of `extension dev` is on while its run lasts; a test extension stays linked, so a person turns it on and off.
                            disabled={entry.dev && !test}
                            label={t('extensions.enabled')}
                            onCheckedChange={(next) => setInstalledEnabled(id, manifest.name, next)}
                        />
                    }
                />
                {!entry.dev && (
                    <SettingsRow
                        label={t('extensions.remove')}
                        description={t('extensions.removeDescription')}
                        control={<Button onClick={() => removeInstalled(id, manifest.name, onRemoved)}>{t('extensions.remove')}</Button>}
                    />
                )}
            </SettingsSection>
            {entry.enabled && <SchemaSettings id={id} />}
            {settings !== undefined && entry.enabled && createElement(settings.component)}
            <PermissionsSection permissions={manifest.permissions} />
        </div>
    );
}

function InstalledGroup({
    title,
    entries,
    selected,
    onSelect
}: {
    title: string;
    entries: readonly InstalledClientExtension[];
    selected: string;
    onSelect: (id: string) => void;
}) {
    const { t } = useTranslation('settings');

    if (entries.length === 0) {
        return null;
    }

    return (
        <>
            <SectionLabel className="px-3 pt-3 pb-1">{title}</SectionLabel>
            {entries.map((entry) => {
                const { id, name } = entry.manifest;

                const row = (
                    <MasterItem key={id} selected={selected === id} onSelect={() => onSelect(id)}>
                        <ExtensionTile icon={extensionIconUrl(entry)} color={entry.manifest.color} size={LIST_ROW_TILE} />
                        {name}
                    </MasterItem>
                );

                // A linked extension can be neither turned off nor removed here, so it has nothing to offer.
                if (entry.dev) {
                    return row;
                }

                return (
                    <ContextMenu.Root key={id}>
                        <ContextMenu.Trigger className="contents">{row}</ContextMenu.Trigger>
                        <ContextMenu.Popup>
                            <ContextMenu.CheckboxItem checked={entry.enabled} onCheckedChange={(next) => setInstalledEnabled(id, name, next)}>
                                {t('extensions.enabled')}
                            </ContextMenu.CheckboxItem>
                            <ContextMenu.Separator />
                            <ContextMenu.Item
                                className="text-status-error"
                                onClick={() => removeInstalled(id, name, () => selected === id && onSelect(BROWSE))}
                            >
                                <Icon icon={Trash} size={14} /> {t('extensions.remove')}
                            </ContextMenu.Item>
                        </ContextMenu.Popup>
                    </ContextMenu.Root>
                );
            })}
        </>
    );
}

export function ExtensionsPane() {
    const { t } = useTranslation('settings');
    const installed = useInstalledExtensions((state) => state.installed);
    const clientBuiltIns = useContributions((state) => state.builtIns);
    const extensions = useInstalledExtensions();
    const [selected, setSelected] = useState(BROWSE);
    const { provenance } = extensions;
    // The checkout links them in the order its folders list, which reads as no order at all.
    const testing = installed
        .filter((entry) => entry.dev && provenance?.[entry.manifest.id] === 'development')
        .sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
    const developing = installed.filter((entry) => entry.dev && !testing.includes(entry));
    const fromStore = installed.filter((entry) => !entry.dev && provenance?.[entry.manifest.id] !== 'built-in');
    // Listed once, whether it brings a `client/`, a `server/` or both.
    const builtIns = [
        ...clientBuiltIns.map((entry) => ({ id: entry.id, name: entry.manifest.name, color: entry.manifest.color, icon: entry.icon })),
        ...machineBuiltInsIn(extensions)
            .filter((entry) => !clientBuiltIns.some((each) => each.id === entry.manifest.id))
            .map((entry) => ({ id: entry.manifest.id, name: entry.manifest.name, color: entry.manifest.color, icon: undefined }))
    ];

    useEffect(() => {
        void syncExtensions();
    }, []);

    if (desktop()?.extensions === undefined && !IS_STATION) {
        return <p className="text-sm text-text-muted">{t('extensions.desktopOnly')}</p>;
    }

    return (
        <MasterDetail
            listWidth={280}
            listLabel={t('extensions.list')}
            list={
                <>
                    <MasterItem selected={selected === BROWSE} onSelect={() => setSelected(BROWSE)}>
                        <span className="inline-flex shrink-0 items-center justify-center" style={{ width: LIST_ROW_TILE }}>
                            <Icon icon={Store} size={16} />
                        </span>
                        {t('extensions.browse')}
                    </MasterItem>
                    <MasterItem selected={selected === DISK} onSelect={() => setSelected(DISK)}>
                        <span className="inline-flex shrink-0 items-center justify-center" style={{ width: LIST_ROW_TILE }}>
                            <Icon icon={HardDrive} size={16} />
                        </span>
                        {t('extensions.fromDisk')}
                    </MasterItem>
                    <InstalledGroup title={t('extensions.groupDevelopment')} entries={developing} selected={selected} onSelect={setSelected} />
                    <InstalledGroup title={t('extensions.groupTest')} entries={testing} selected={selected} onSelect={setSelected} />
                    <InstalledGroup title={t('extensions.groupInstalled')} entries={fromStore} selected={selected} onSelect={setSelected} />
                    {builtIns.length > 0 && <SectionLabel className="px-3 pt-3 pb-1">{t('extensions.builtIn')}</SectionLabel>}
                    {builtIns.map((entry) => (
                        <MasterItem key={entry.id} selected={selected === entry.id} onSelect={() => setSelected(entry.id)}>
                            <ExtensionTile icon={entry.icon} color={entry.color} size={LIST_ROW_TILE} />
                            {entry.name}
                        </MasterItem>
                    ))}
                </>
            }
            detail={
                <>
                    {extensionsInSafeMode() && <p className="text-sm text-text-muted">{t('extensions.safeMode')}</p>}
                    {selected === BROWSE ? (
                        <BrowseDetail onShown={setSelected} />
                    ) : selected === DISK ? (
                        <DiskDetail onShown={setSelected} />
                    ) : builtIns.some((entry) => entry.id === selected) ? (
                        <BuiltInDetail key={selected} id={selected} />
                    ) : (
                        <InstalledDetail id={selected} onRemoved={() => setSelected(BROWSE)} />
                    )}
                </>
            }
        />
    );
}

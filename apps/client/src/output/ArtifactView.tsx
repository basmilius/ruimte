import { AgentModelLabel } from '@adecore/agents-react/providers';
import { useChats } from '@adecore/agents-react/state';
import { patchOf } from '@adecore/merge';
import {
    Button,
    EmptyState,
    ErrorBoundary,
    Icon,
    IconButton,
    LazyBoundary,
    Menu,
    Pill,
    Popover,
    ScrollArea,
    SectionLabel,
    Tooltip,
    lazyNamed
} from '@adecore/ui';
import { formatBytes, formatDayClock } from '@adecore/ui/format';
import { type Artifact, type ArtifactFile, type ArtifactGetResult, type ArtifactProvenance, type ArtifactVersion } from '@ruimte/contracts';
import {
    ArrowRight,
    ChevronDown,
    CircleAlert,
    Clock,
    Download,
    FileQuestion,
    GitCompare,
    Info,
    Lock,
    MoreHorizontal,
    Package,
    Trash2,
    WifiOff,
    type LucideIcon
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { CommitFileTree } from '@/files/CommitFileTree';
import { FileToolbarToggle } from '@/files/FileToolbar';
import { COMMIT_TREE_MIN_WIDTH, TreeSplit } from '@/files/TreeSplit';
import { useCanRemove } from '@/output/artifact-actions';
import { artifactFileRef, canDownloadFile, downloadFile, useArtifactText, type ArtifactFileRef } from '@/output/artifact-bytes';
import { comparable } from '@/output/artifact-list';
import { ArtifactFileBody } from '@/output/ArtifactFileBody';
import { ArtifactMenuItems, DownloadFileItem } from '@/output/ArtifactMenuItems';
import type { CopyToProjectRequest } from '@/output/CopyToProjectDialog';
import { baseNameOf, distinctNames } from '@/output/file-names';
import { fileViewOf, firstShownFile } from '@/output/file-view';
import { showChat, useChatName } from '@/output/kinds';
import { selectArtifactVersion, useArtifactSelection } from '@/output/open';
import { RemoveArtifactDialog, type RemoveArtifactRequest } from '@/output/RemoveArtifactDialog';
import { useArtifact } from '@/output/use-artifact';
import { useEndpointId } from '@/state/current-endpoint';
import { useEndpointIdOfMachine, useEndpointLabel, useEndpoints } from '@/state/endpoints';
import { artifactTabKey } from '@/state/files';
import { useGit } from '@/state/git';
import { endpointKey } from '@/state/keys';
import { showRoutine } from '@/state/routines-panel';
import { ImageMenu } from '@/surface/CopyImage';
import { useFileToolbarSlot } from '@/surface/panels/file-toolbar-slot';
import { useMachineAnswers } from '@/transport/features';
import { useMachineUrl } from '@/transport/machine-url';

const UnifiedDiff = lazyNamed(() => import('@adecore/agents-react/chat/ui'), 'UnifiedDiff');
const CopyToProjectDialog = lazyNamed(() => import('@/output/CopyToProjectDialog'), 'CopyToProjectDialog');

/*
 * One artifact of Output as a view: the version picked across the whole width, with its versions,
 * where it came from and what to do with it behind the controls of the bar. Every byte is read by the
 * artifact's id and a version's id; the view never names a path on the machine.
 */
export function ArtifactView({
    artifactId,
    machineId,
    pin,
    inItsRoutine = false
}: {
    artifactId: string;
    machineId?: string;
    pin?: ArtifactPin;
    inItsRoutine?: boolean;
}) {
    const { t } = useTranslation('output');
    const own = useEndpointId();
    const elsewhere = useEndpointIdOfMachine(machineId ?? '');
    const endpointId = machineId === undefined ? own : elsewhere;
    const answers = useMachineAnswers(endpointId, 'artifact.get');
    const state = useArtifact(endpointId, artifactId, answers);

    if (!answers) {
        return <Centered icon={CircleAlert}>{t('panel.tooOld')}</Centered>;
    }
    if (state.status === 'loading') {
        return (
            <Centered busy>
                <span>{t('view.loading')}</span>
            </Centered>
        );
    }
    if (state.status === 'unreachable') {
        return <Centered icon={WifiOff}>{t('view.unreachable')}</Centered>;
    }
    if (state.status === 'gone') {
        return <Centered icon={Package}>{t('view.gone')}</Centered>;
    }
    if (state.status === 'failed') {
        return <Centered icon={CircleAlert}>{state.message}</Centered>;
    }
    return <ArtifactBody endpointId={endpointId} machineId={machineId} result={state.result} pin={pin} inItsRoutine={inItsRoutine} />;
}

/*
 * The version a view of the project stays on, stored with the view the way a node stores it: null
 * follows the latest. Without one the version picked is the window's, as for a loose tab.
 */
interface ArtifactPin {
    version: string | null;
    set(version: string | null): void;
}

function Centered({ icon, busy, children }: { icon?: LucideIcon; busy?: boolean; children: ReactNode }) {
    return (
        <div className="grid min-h-0 grow place-items-center">
            <EmptyState icon={icon} busy={busy}>
                {children}
            </EmptyState>
        </div>
    );
}

/* `machineId` is set for an artifact another machine of the account keeps, which the window copies but never writes into. */
function ArtifactBody({
    endpointId,
    machineId,
    result,
    pin,
    inItsRoutine
}: {
    endpointId: string;
    machineId: string | undefined;
    result: ArtifactGetResult;
    pin: ArtifactPin | undefined;
    inItsRoutine: boolean;
}) {
    const { t } = useTranslation('output');
    const { artifact, versions } = result;
    const selected = useArtifactSelection((s) => s.versions[artifactTabKey(artifact.artifactId, machineId)] ?? null);
    const chosen = pin === undefined ? selected : pin.version;
    const [picked, setPicked] = useState<PickedFile | null>(null);
    const [comparing, setComparing] = useState(false);
    const [baseId, setBaseId] = useState<string | null>(null);
    const [copy, setCopy] = useState<CopyToProjectRequest | null>(null);
    const [removing, setRemoving] = useState<RemoveArtifactRequest | null>(null);
    const canRemove = useCanRemove(endpointId, machineId);
    const latest = versions[0]!;
    const totalBytes = versions.reduce((sum, entry) => sum + entry.bytes, 0);
    const askRemove = (target: ArtifactVersion | null): void =>
        setRemoving({ artifact, version: target, versionCount: versions.length, totalBytes, open: true });
    // A version picked from the panel that a cleanup took since is said to be gone, not swapped for another.
    const version = chosen === null ? latest : (versions.find((entry) => entry.versionId === chosen) ?? null);
    const shownFile = version === null ? 0 : picked?.versionId === version.versionId ? picked.file : firstShownFile(version);
    const canCompare = version !== null && versions.length > 1 && comparable(version);
    const compare = comparing && canCompare;
    const base = compare ? baseFor(versions, version, baseId) : null;
    const routineId = version?.provenance.routineId;

    const pick = (chosenVersion: ArtifactVersion): void => {
        const next = chosenVersion.versionId === latest.versionId ? null : chosenVersion.versionId;
        if (pin === undefined) {
            selectArtifactVersion(artifact.artifactId, next, machineId);
        } else {
            pin.set(next);
        }
    };

    // Pin to canvas keeps the version picked unless that is the latest, which the node then follows.
    const menu =
        version === null ? null : (
            <ArtifactMenuItems
                endpointId={endpointId}
                machineId={machineId}
                artifact={artifact}
                version={version}
                pinVersion={version.versionId === latest.versionId ? null : version.versionId}
                shownFile={shownFile}
                sidebar={pin === undefined}
                onCopy={() => setCopy({ version, open: true, round: (copy?.round ?? 0) + 1 })}
                onRemove={() => askRemove(null)}
            />
        );

    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            <ArtifactToolbar asView={pin !== undefined}>
                <VersionsMenu versions={versions} selected={version} onPick={pick} onRemove={canRemove ? askRemove : undefined} />
                {compare && version !== null && base !== null && (
                    <BaseMenu versions={versions} version={version} base={base} onPick={(picked) => setBaseId(picked.versionId)} />
                )}
                <span className="grow" />
                <FileToolbarToggle
                    icon={GitCompare}
                    label={canCompare ? t('view.compare') : t('view.compareOff')}
                    active={compare}
                    disabled={!canCompare}
                    onClick={() => setComparing(!comparing)}
                />
                {machineId === undefined && routineId !== undefined && !inItsRoutine && (
                    <IconButton
                        icon={Clock}
                        size="sm"
                        label={t('view.openInRoutine')}
                        onClick={() => {
                            const runId = version?.provenance.runId;
                            showRoutine({ projectId: artifact.projectId, routineId }, runId === undefined ? 'newest' : { runId });
                        }}
                    />
                )}
                {version !== null && <OriginPopover endpointId={endpointId} version={version} latest={latest} chatPresent={result.chatPresent} />}
                {menu !== null && (
                    <Menu.Root>
                        <IconButton icon={MoreHorizontal} size="sm" label={t('common:action.more')} render={<Menu.Trigger />} />
                        <Menu.Popup align="end" className="min-w-52">
                            {menu}
                        </Menu.Popup>
                    </Menu.Root>
                )}
            </ArtifactToolbar>
            <div className="flex min-h-0 min-w-0 grow flex-col">
                {version === null ? (
                    <Centered icon={Package}>
                        <span className="flex flex-col gap-1">
                            <span className="text-text">{t('view.versionGone')}</span>
                            <span>{t('view.versionGoneDetail')}</span>
                        </span>
                    </Centered>
                ) : (
                    <ErrorBoundary label={t('view.failed')} resetKeys={[version.versionId, base?.versionId ?? '']} className="flex min-h-0 grow flex-col">
                        {compare && base !== null ? (
                            <CompareBody endpointId={endpointId} artifact={artifact} version={version} base={base} />
                        ) : (
                            <VersionFiles
                                endpointId={endpointId}
                                artifact={artifact}
                                version={version}
                                shown={shownFile}
                                onPick={(file) => setPicked({ versionId: version.versionId, file })}
                                menu={menu}
                            />
                        )}
                    </ErrorBoundary>
                )}
            </div>
            {machineId === undefined && (
                <LazyBoundary>
                    <CopyToProjectDialog
                        endpointId={endpointId}
                        artifact={artifact}
                        request={copy}
                        onClose={() => copy !== null && setCopy({ ...copy, open: false })}
                    />
                </LazyBoundary>
            )}
            <RemoveArtifactDialog endpointId={endpointId} request={removing} onClose={() => removing !== null && setRemoving({ ...removing, open: false })} />
        </div>
    );
}

function baseFor(versions: readonly ArtifactVersion[], version: ArtifactVersion | null, baseId: string | null): ArtifactVersion | null {
    if (version === null) {
        return null;
    }
    const chosen = versions.find((entry) => entry.versionId === baseId && entry.versionId !== version.versionId && comparable(entry));
    if (chosen !== undefined) {
        return chosen;
    }
    const index = versions.indexOf(version);
    return versions.slice(index + 1).find(comparable) ?? versions.find((entry) => entry !== version && comparable(entry)) ?? null;
}

/* A view hands its controls to the bar its view already carries; a loose tab draws one under the tabs, so the tab bar keeps only tabs. */
function ArtifactToolbar({ asView, children }: { asView: boolean; children: ReactNode }) {
    const { host, mount } = useFileToolbarSlot();
    if (asView && host !== null) {
        return createPortal(children, host);
    }
    // A slot between two mounts, as when the cell bar folds, is not a bar to draw instead.
    if (asView && mount !== null) {
        return null;
    }
    // The measures of a view's separate bar (`data-pane-actions` in CellToolbar and its slot in ViewToolbar), so both read the same.
    return (
        <div className="flex h-10 shrink-0 items-center border-b border-border bg-surface px-2 text-xs">
            <div className="flex min-w-0 grow items-center justify-end gap-1">{children}</div>
        </div>
    );
}

function versionLabel(version: ArtifactVersion): { number: number; date: string } {
    return { number: version.number, date: formatDayClock(version.createdAt) };
}

/* A label that adds nothing to the bar's least width, so a narrow bar truncates it before the cell folds the controls away. */
function ShrinkingLabel({ children }: { children: ReactNode }) {
    return (
        <span className="grid min-w-6 grid-cols-[minmax(0,max-content)]">
            <span className="truncate tabular-nums">{children}</span>
        </span>
    );
}

function VersionsMenu({
    versions,
    selected,
    onPick,
    onRemove
}: {
    versions: readonly ArtifactVersion[];
    selected: ArtifactVersion | null;
    onPick(version: ArtifactVersion): void;
    onRemove?: (version: ArtifactVersion) => void;
}) {
    const { t } = useTranslation('output');
    const latest = versions[0]!;
    return (
        <Menu.Root>
            <Menu.Trigger render={<Button size="xs" variant="ghost" className="shrink! in-data-bold:text-text" aria-label={t('view.versions')} />}>
                <ShrinkingLabel>{selected === null ? t('view.versionGone') : t('view.versionRow', versionLabel(selected))}</ShrinkingLabel>
                {selected?.versionId === latest.versionId && (
                    <Pill size="sm" className="in-data-bold:text-text">
                        {t('view.latest')}
                    </Pill>
                )}
                <Icon icon={ChevronDown} size={12} className="shrink-0" />
            </Menu.Trigger>
            <Menu.Popup align="start" className="max-h-80 min-w-64 overflow-y-auto">
                <Menu.RadioGroup
                    value={selected?.versionId ?? ''}
                    onValueChange={(next: string) => {
                        const picked = versions.find((entry) => entry.versionId === next);
                        if (picked !== undefined) {
                            onPick(picked);
                        }
                    }}
                >
                    {versions.map((version) => {
                        const item = (
                            <Menu.RadioItem key={version.versionId} value={version.versionId} className="tabular-nums" closeOnClick>
                                <span className="grow truncate">{t('view.versionRow', versionLabel(version))}</span>
                                {version.versionId === latest.versionId && <Pill size="sm">{t('view.latest')}</Pill>}
                                <Menu.Hint>{formatBytes(version.bytes)}</Menu.Hint>
                            </Menu.RadioItem>
                        );
                        if (onRemove === undefined) {
                            return item;
                        }
                        return (
                            <Menu.Row key={version.versionId} aria-label={t('view.versionRow', versionLabel(version))}>
                                {item}
                                <Menu.RowAction icon={Trash2} label={t('remove.version')} onClick={() => onRemove(version)} />
                            </Menu.Row>
                        );
                    })}
                </Menu.RadioGroup>
            </Menu.Popup>
        </Menu.Root>
    );
}

function BaseMenu({
    versions,
    version,
    base,
    onPick
}: {
    versions: readonly ArtifactVersion[];
    version: ArtifactVersion;
    base: ArtifactVersion;
    onPick(version: ArtifactVersion): void;
}) {
    const { t } = useTranslation('output');
    const choices = versions.filter((entry) => entry.versionId !== version.versionId && comparable(entry));
    return (
        <Menu.Root>
            <Menu.Trigger render={<Button size="xs" variant="ghost" className="shrink!" aria-label={t('view.pickBase')} />}>
                <ShrinkingLabel>{t('view.comparedWith', { number: base.number })}</ShrinkingLabel>
                <Icon icon={ChevronDown} size={12} className="shrink-0" />
            </Menu.Trigger>
            <Menu.Popup align="start" className="max-h-80 min-w-64 overflow-y-auto">
                <Menu.RadioGroup
                    value={base.versionId}
                    onValueChange={(next: string) => {
                        const picked = choices.find((entry) => entry.versionId === next);
                        if (picked !== undefined) {
                            onPick(picked);
                        }
                    }}
                >
                    {choices.map((entry) => (
                        <Menu.RadioItem key={entry.versionId} value={entry.versionId} className="tabular-nums" closeOnClick>
                            {t('view.versionRow', versionLabel(entry))}
                        </Menu.RadioItem>
                    ))}
                </Menu.RadioGroup>
            </Menu.Popup>
        </Menu.Root>
    );
}

/* A file a person picked, which holds for the version it is in. */
interface PickedFile {
    readonly versionId: string;
    readonly file: number;
}

interface VersionFilesProps {
    endpointId: string;
    artifact: Artifact;
    version: ArtifactVersion;
    shown: number;
    onPick(file: number): void;
    menu: ReactNode;
}

/* A version in its view: one file across the whole width, several as a tree beside the one picked, the way changes are read. */
function VersionFiles({ endpointId, artifact, version, shown, onPick, menu }: VersionFilesProps) {
    const { t } = useTranslation('output');
    const treeWidth = useGit((s) => s.commitTreeWidth);
    const body = <FileBody endpointId={endpointId} artifact={artifact} version={version} index={shown} menu={menu} />;

    if (version.files.length === 1) {
        return body;
    }

    const names = distinctNames(version.files);
    const rows = names.map((path) => ({ path, diff: '', added: 0, deleted: 0, binary: false }));

    const tree = (
        <div className="flex min-h-0 grow flex-col overflow-hidden py-1">
            <ErrorBoundary label={t('view.failed')} resetKeys={[version.versionId]} className="min-h-0 grow">
                {/* A tree of its own per version: a selection it still held would pick a file of the one before. */}
                <CommitFileTree
                    key={version.versionId}
                    files={rows}
                    shown={names[shown]!}
                    onPick={(path) => onPick(names.indexOf(path))}
                    marks={({ path }) => [{ text: formatBytes(version.files[names.indexOf(path)]!.size) }]}
                    menu={({ path }) => (
                        <DownloadFileItem endpointId={endpointId} artifact={artifact} version={version} file={names.indexOf(path)} label={t('view.download')} />
                    )}
                    label={t('view.files')}
                />
            </ErrorBoundary>
        </div>
    );

    return (
        <TreeSplit
            side={tree}
            width={treeWidth}
            minWidth={COMMIT_TREE_MIN_WIDTH}
            onWidth={(next) => useGit.getState().setCommitTreeWidth(next)}
            stackedHeight="h-60"
        >
            <div className="flex min-h-0 min-w-0 grow flex-col">{body}</div>
        </TreeSplit>
    );
}

/*
 * What a version holds as a node on a canvas draws it, too small for a tree beside a file. Several
 * pictures stand together, any other set shows one file at a time.
 */
export function VersionBody({ endpointId, artifact, version }: { endpointId: string; artifact: Artifact; version: ArtifactVersion }) {
    const [picked, setPicked] = useState<PickedFile | null>(null);
    if (version.files.length > 1 && version.files.every((file) => fileViewOf(file) === 'image')) {
        return <ImagesBody endpointId={endpointId} artifact={artifact} version={version} />;
    }
    const index = picked !== null && picked.versionId === version.versionId ? picked.file : firstShownFile(version);
    return (
        <div className="flex min-h-0 min-w-0 grow flex-col">
            {version.files.length > 1 && (
                <FilePicker files={version.files} index={index} onPick={(next) => setPicked({ versionId: version.versionId, file: next })} />
            )}
            <FileBody endpointId={endpointId} artifact={artifact} version={version} index={index} />
        </div>
    );
}

interface FileBodyProps {
    endpointId: string;
    artifact: Artifact;
    version: ArtifactVersion;
    index: number;
    menu?: ReactNode;
}

/* One file of a version, drawn by what it is, whatever the artifact's kind says. */
function FileBody({ endpointId, artifact, version, index, menu }: FileBodyProps) {
    const file = version.files[index]!;

    if (fileViewOf(file) === 'none') {
        return <NoPreview endpointId={endpointId} artifact={artifact} version={version} index={index} />;
    }

    return (
        <ArtifactFileBody
            key={`${version.versionId}:${index}`}
            endpointId={endpointId}
            reference={artifactFileRef(artifact, version, index)}
            file={file}
            files={version.files}
            title={artifact.title}
            createdAt={version.createdAt}
            menu={menu}
        />
    );
}

/* A file there is nothing to show of says what it is, and is handed over as it is. */
function NoPreview({ endpointId, artifact, version, index }: FileBodyProps) {
    const { t } = useTranslation('output');
    const file = version.files[index]!;
    const downloads = canDownloadFile(file);

    const download = (
        <Button variant="secondary" size="sm" onClick={() => downloadFile(endpointId, artifact, version, index)}>
            <Icon icon={Download} size={14} /> {t('view.download')}
        </Button>
    );

    return (
        <div className="grid min-h-0 grow place-items-center">
            <EmptyState icon={FileQuestion} action={downloads ? download : undefined}>
                <span className="flex flex-col gap-1">
                    <span className="text-text">{baseNameOf(file.name)}</span>
                    <span>{t('view.noPreviewSize', { size: formatBytes(file.size) })}</span>
                    {!downloads && <span>{t('view.downloadTooLarge')}</span>}
                </span>
            </EmptyState>
        </div>
    );
}

function FilePicker({ files, index, onPick }: { files: readonly ArtifactFile[]; index: number; onPick: (index: number) => void }) {
    const { t } = useTranslation('output');
    return (
        <ScrollArea
            axis="x"
            role="group"
            aria-label={t('view.files')}
            className="h-9 shrink-0 border-b border-border"
            viewportClassName="flex items-center gap-1 px-2"
        >
            {files.map((file, i) => (
                <Button
                    key={i}
                    size="xs"
                    variant={i === index ? 'secondary' : 'ghost'}
                    aria-pressed={i === index}
                    className="shrink-0"
                    onClick={() => onPick(i)}
                >
                    {file.name}
                </Button>
            ))}
        </ScrollArea>
    );
}

function CompareBody({ endpointId, artifact, version, base }: { endpointId: string; artifact: Artifact; version: ArtifactVersion; base: ArtifactVersion }) {
    const { t } = useTranslation('output');
    // Whichever of the two is on screen, the diff runs forward in time, so + is what the newer one added.
    const [older, newer] = base.number < version.number ? [base, version] : [version, base];
    const file = newer.files[0]!;
    const next = useArtifactText(endpointId, artifactFileRef(artifact, newer, 0), file);
    const old = useArtifactText(endpointId, artifactFileRef(artifact, older, 0), older.files[0]!);
    if (next.status === 'loading' || old.status === 'loading') {
        return <Centered busy>{t('view.loading')}</Centered>;
    }
    if (next.status === 'failed' || old.status === 'failed') {
        return <Centered icon={CircleAlert}>{t('view.readFailed')}</Centered>;
    }
    const patch = patchOf(old.text, next.text);
    const lines = patch.hunks.flatMap((hunk) => hunk.lines);
    const added = lines.filter((line) => line.kind === 'insert').length;
    const removed = lines.filter((line) => line.kind === 'delete').length;
    return (
        <div className="flex min-h-0 grow flex-col">
            <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-4 text-xs text-text-muted">
                <span
                    role="group"
                    aria-label={t('view.compareRange', { from: older.number, to: newer.number })}
                    className="flex min-w-0 items-center gap-1.5 tabular-nums"
                >
                    <span>{t('view.versionNumber', { number: older.number })}</span>
                    <Icon icon={ArrowRight} size={12} className="shrink-0" />
                    <span className="text-text">{t('view.versionNumber', { number: newer.number })}</span>
                </span>
                <span className="grow" />
                <span className="text-positive tabular-nums">+{added}</span>
                <span className="text-status-error tabular-nums">-{removed}</span>
            </div>
            {patch.hunks.length === 0 ? (
                <Centered icon={GitCompare}>{t('view.noChange')}</Centered>
            ) : (
                <ScrollArea axis="both" className="grow" viewportClassName="file-diff flex flex-col">
                    <LazyBoundary>
                        <UnifiedDiff
                            change={{ path: file.name, kind: 'update', diff: patch.text }}
                            contents={{ old: old.text, new: next.text }}
                            overflow="wrap"
                            fill
                        />
                    </LazyBoundary>
                </ScrollArea>
            )}
        </div>
    );
}

function ImagesBody({ endpointId, artifact, version }: { endpointId: string; artifact: Artifact; version: ArtifactVersion }) {
    return (
        <ScrollArea axis="both" className="grow bg-surface-sunken" viewportClassName="flex flex-col items-center gap-4 p-4">
            {version.files.map((file, index) => (
                <ArtifactImage key={index} endpointId={endpointId} reference={artifactFileRef(artifact, version, index)} name={file.name} />
            ))}
        </ScrollArea>
    );
}

function ArtifactImage({ endpointId, reference, name }: { endpointId: string; reference: ArtifactFileRef; name: string }) {
    const bytes = useMachineUrl({ kind: 'artifact', ...reference }, endpointId);
    return bytes.url === null ? null : (
        <ImageMenu url={bytes.url}>
            <img src={bytes.url} alt={name} className="max-w-full object-contain" />
        </ImageMenu>
    );
}

function OriginPopover({
    endpointId,
    version,
    latest,
    chatPresent
}: {
    endpointId: string;
    version: ArtifactVersion;
    latest: ArtifactVersion;
    chatPresent: boolean;
}) {
    const { t } = useTranslation('output');
    const provenance = version.provenance;
    const chatId = provenance.chatId;
    const chatName = useChatName(chatId);
    const listed = useChats((s) => chatId !== undefined && s.statusByKey[endpointKey(endpointId, chatId)] !== undefined);
    const present = chatName !== null || listed || (chatId !== undefined && chatId === latest.provenance.chatId && chatPresent);
    const machine = useEndpointLabel(endpointId) ?? '';
    const originId = version.origin?.machineId;
    const origin = useEndpoints((s) =>
        originId === undefined ? null : (s.endpoints.find((entry) => entry.id === originId || entry.daemonId === originId)?.label ?? null)
    );
    return (
        <Popover.Root>
            <IconButton icon={Info} size="sm" label={t('view.info')} render={<Popover.Trigger />} />
            <Popover.Popup align="end" sideOffset={6} className="flex max-h-96 w-80 flex-col gap-5 overflow-y-auto p-4">
                <div className="flex flex-col gap-3">
                    <SectionLabel render={<h3 />}>{t('view.info')}</SectionLabel>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                        <InfoRow label={t('info.maker')}>
                            <Maker endpointId={endpointId} provenance={provenance} />
                        </InfoRow>
                        {chatId !== undefined && (
                            <InfoRow label={t('info.chat')}>
                                {chatName !== null ? (
                                    <Tooltip label={chatName === '' ? t('info.chatElsewhere') : chatName}>
                                        {/* A block, since an inline button as wide as its text overflows the row without an ellipsis. */}
                                        <button
                                            type="button"
                                            className="block max-w-full truncate text-left text-text hover:underline"
                                            onClick={() => showChat(chatId)}
                                        >
                                            {chatName === '' ? t('info.chatElsewhere') : chatName}
                                        </button>
                                    </Tooltip>
                                ) : present ? (
                                    t('info.chatElsewhere')
                                ) : (
                                    <span className="text-text-muted">{t('info.chatRemoved')}</span>
                                )}
                            </InfoRow>
                        )}
                        {version.files.length === 1 && (
                            <InfoRow label={t('info.file')}>
                                <span className="flex gap-2">
                                    <span className="truncate">{version.files[0]!.name}</span>
                                    <span className="shrink-0 text-text-muted">{formatBytes(version.files[0]!.size)}</span>
                                </span>
                            </InfoRow>
                        )}
                        <InfoRow label={t('info.machine')}>{machine}</InfoRow>
                        {originId !== undefined && <InfoRow label={t('info.copiedFrom')}>{origin ?? t('info.otherMachine')}</InfoRow>}
                    </dl>
                    <p className="flex gap-2 rounded-md bg-surface-sunken px-3 py-2 text-xs text-text-muted">
                        <Icon icon={Lock} size={14} className="mt-0.5 shrink-0 text-text-faint" />
                        <span>{t('info.note')}</span>
                    </p>
                </div>
                {version.copiedTo.length > 0 && (
                    <div className="flex flex-col gap-2">
                        <SectionLabel render={<h3 />}>{t('info.copiedTo')}</SectionLabel>
                        <ul className="flex flex-col gap-1 text-xs text-text-muted">
                            {version.copiedTo.map((path) => (
                                <li key={path} className="truncate font-mono">
                                    {path}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </Popover.Popup>
        </Popover.Root>
    );
}

/*
 * Who made a version: a person, a routine, or an agent by its CLI's mark and the model it ran, named
 * the way the machine's catalog names it. A version saved before the machine noted either says Agent.
 */
function Maker({ endpointId, provenance }: { endpointId: string; provenance: ArtifactProvenance }) {
    const { t } = useTranslation('output');
    const { agent, model } = provenance;
    if (provenance.maker !== 'agent' || (agent === undefined && model === undefined)) {
        return t(`info.makers.${provenance.maker}`);
    }
    // Without the CLI there is no catalog to name the model by, so its slug stands as it is.
    return agent === undefined ? <span className="truncate">{model}</span> : <AgentModelLabel provider={agent} model={model} scopeId={endpointId} />;
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
    return (
        <>
            <dt className="text-text-faint">{label}</dt>
            <dd className="min-w-0 truncate text-text">{children}</dd>
        </>
    );
}

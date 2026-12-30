import {
    Button,
    ButtonGroup,
    ContextMenu,
    ErrorBoundary,
    Icon,
    IconButton,
    Input,
    LazyBoundary,
    lazyNamed,
    Menu,
    PanelEmpty,
    ScrollArea,
    SectionLabel,
    useNow
} from '@adecore/ui';
import { formatBytes, formatMoment } from '@adecore/ui/format';
import type { ArtifactSummary, RemoteLink } from '@ruimte/contracts';
import {
    Bot,
    CalendarClock,
    CircleAlert,
    HardDrive,
    LayoutGrid,
    ListChecks,
    ListFilter,
    Search,
    Square,
    SquareCheck,
    User,
    type LucideIcon
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { startArtifactDrag } from '@/output/artifact-drag';
import {
    ALL,
    DATES,
    defaultFilters,
    filtersChanged,
    groupByDate,
    KINDS,
    matchesFilters,
    rangeBetween,
    routinesOf,
    SIZES,
    SOURCES,
    type ArtifactSource,
    type OutputFilters
} from '@/output/artifact-list';
import { ArtifactMenuItems } from '@/output/ArtifactMenuItems';
import { useArtifactList } from '@/output/artifacts';
import type { CopyToProjectRequest } from '@/output/CopyToProjectDialog';
import { useLinkedMachines } from '@/output/linked-machines';
import { KindTile, OutputProjectGlyph } from '@/output/look';
import { useOutputRequest } from '@/output/open';
import { openArtifactFrom } from '@/output/open-in-project';
import { RemoveArtifactDialog, RemoveArtifactsDialog, type RemoveArtifactRequest, type RemoveArtifactsRequest } from '@/output/RemoveArtifactDialog';
import { useEndpointId } from '@/state/current-endpoint';
import { useEndpointIdOfMachine, useEndpointLabel } from '@/state/endpoints';
import { useProject } from '@/state/project';
import { useUi } from '@/state/ui';
import { PanelHeaderActions, PanelHeaderSlot } from '@/surface/PanelHeaderSlot';
import { FILE_TOOLBAR } from '@/surface/panels/classes';
import { useMachineAnswers } from '@/transport/features';
import { OutputScene } from '@/ui/EmptyScenes';

const CopyToProjectDialog = lazyNamed(() => import('@/output/CopyToProjectDialog'), 'CopyToProjectDialog');

const MINUTE_MS = 60_000;

const SOURCE_ICONS: Record<ArtifactSource, LucideIcon> = { agent: Bot, person: User, routine: CalendarClock };

const NO_ARTIFACTS: readonly ArtifactSummary[] = [];

function filtersFor(asked: string, projectId: string | null): OutputFilters {
    return asked === projectId ? defaultFilters(projectId) : { ...defaultFilters(projectId), project: ALL };
}

/*
 * Everything the machine keeps in Output, the window's project first. A row opens the artifact as a
 * view, where its versions are. Filters beyond a project are the client's.
 */
export function OutputPanel() {
    const endpointId = useEndpointId();
    const projectId = useProject((s) => s.current?.projectId ?? null);

    // The shell and its panel stay mounted across a project switch, and filters and a selection are about one project.
    return <ProjectOutput key={`${endpointId}\n${projectId ?? ''}`} endpointId={endpointId} projectId={projectId} />;
}

function ProjectOutput({ endpointId, projectId }: { endpointId: string; projectId: string | null }) {
    const { t } = useTranslation('output');
    const answers = useMachineAnswers(endpointId, 'artifact.list');
    const list = useArtifactList(endpointId, {}, answers);
    const request = useOutputRequest((s) => s.project);
    const [filters, setFilters] = useState<OutputFilters>(() => (request === null ? defaultFilters(projectId) : filtersFor(request.projectId, projectId)));
    const [taken, setTaken] = useState(request);
    // A request that came while the panel was already open sets the filters the way a person would.
    if (request !== null && request !== taken) {
        setTaken(request);
        setFilters(filtersFor(request.projectId, projectId));
    }
    useEffect(() => {
        if (request !== null) {
            useOutputRequest.setState({ project: null });
        }
    }, [request]);
    const [searchOpen, setSearchOpen] = useState(false);
    const [query, setQuery] = useState('');
    const now = useNow(MINUTE_MS);
    const linked = useLinkedMachines();
    const [copying, setCopying] = useState<{ artifact: ArtifactSummary; request: CopyToProjectRequest } | null>(null);
    const [removing, setRemoving] = useState<RemoveArtifactRequest | null>(null);
    const canSelect = useMachineAnswers(endpointId, 'artifact.removeMany');
    const [selecting, setSelecting] = useState(false);
    const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
    const [anchor, setAnchor] = useState<string | null>(null);
    const [removingMany, setRemovingMany] = useState<RemoveArtifactsRequest | null>(null);

    const stopSelecting = (): void => {
        setSelecting(false);
        setSelected(new Set());
        setAnchor(null);
    };

    const artifacts = list?.status === 'ready' ? list.artifacts : NO_ARTIFACTS;
    const shown = artifacts.filter((artifact) => matchesFilters(artifact, filters, query, now));
    const groups = groupByDate(shown, now);
    const ordered = groups.flatMap((entry) => entry.artifacts.map((artifact) => artifact.artifactId));
    // A row a filter hides stays selected, but only what the list shows is counted and removed.
    const picked = shown.filter((artifact) => selected.has(artifact.artifactId));

    const pick = (artifact: ArtifactSummary, event: MouseEvent): void => {
        const { artifactId } = artifact;
        const range = canSelect && event.shiftKey && (selecting || anchor !== null);
        const toggle = canSelect && (selecting || event.metaKey || event.ctrlKey);

        if (range) {
            setSelected(new Set([...selected, ...rangeBetween(ordered, anchor, artifactId)]));
            setSelecting(true);

            return;
        }

        if (!toggle) {
            void openArtifactFrom({ endpointId, projectId: artifact.projectId }, artifactId, artifact.title);

            return;
        }

        const next = new Set(selected);

        if (!next.delete(artifactId)) {
            next.add(artifactId);
        }

        setSelected(next);
        setAnchor(artifactId);
        setSelecting(true);
    };

    const actions: RowActions = {
        copy: (artifact) => setCopying({ artifact, request: { version: artifact.latest, open: true, round: (copying?.request.round ?? 0) + 1 } }),
        remove: (artifact) => setRemoving({ artifact, version: null, versionCount: artifact.versionCount, totalBytes: artifact.totalBytes, open: true }),
        pick
    };

    const header = (
        <PanelHeaderSlot>
            <PanelHeaderActions>
                <ButtonGroup>
                    {canSelect && (
                        <IconButton
                            icon={ListChecks}
                            label={t('panel.select')}
                            active={selecting}
                            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
                        />
                    )}
                    <IconButton icon={Search} label={t('panel.search')} active={searchOpen} onClick={() => setSearchOpen(!searchOpen)} />
                    <FiltersMenu artifacts={artifacts} filters={filters} projectId={projectId} onChange={setFilters} />
                </ButtonGroup>
            </PanelHeaderActions>
        </PanelHeaderSlot>
    );

    if (list === null || list.status !== 'ready') {
        return (
            <>
                {header}
                {list?.status === 'loading' ? (
                    <PanelEmpty busy>{t('panel.loading')}</PanelEmpty>
                ) : (
                    <PanelEmpty icon={CircleAlert}>{list === null ? t('panel.tooOld') : t('panel.failed')}</PanelEmpty>
                )}
            </>
        );
    }

    // The list is the machine's: a project without output shows none of it with no filter a person set.
    const nothingSaved = list.artifacts.length === 0 || (shown.length === 0 && query === '' && !filtersChanged(filters, projectId));
    const everywhere = filters.project === ALL;
    const shownBytes = shown.reduce((sum, artifact) => sum + artifact.totalBytes, 0);
    const allPicked = shown.length > 0 && picked.length === shown.length;

    return (
        <>
            {header}
            <ScopeLine filters={filters} projectId={projectId} onReset={() => setFilters(defaultFilters(projectId))} />
            {searchOpen && (
                <div className="flex shrink-0 px-2 pt-2">
                    <Input
                        icon={Search}
                        className="min-w-0 grow"
                        placeholder={t('panel.search')}
                        aria-label={t('panel.search')}
                        spellCheck={false}
                        autoFocus
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape' && query !== '') {
                                event.stopPropagation();
                                setQuery('');
                            }
                        }}
                    />
                </div>
            )}
            <ScrollArea className="grow" viewportClassName="px-2 pb-2">
                {nothingSaved ? (
                    <PanelEmpty scene={<OutputScene />} title={t('panel.emptyTitle')} fill="full">
                        {t('panel.empty')}
                    </PanelEmpty>
                ) : shown.length === 0 ? (
                    <PanelEmpty fill="full">{t('panel.noMatch')}</PanelEmpty>
                ) : (
                    groups.map(({ group, artifacts: grouped }) => (
                        <section key={group} className="flex flex-col gap-0.5" aria-label={t(`panel.groups.${group}`)}>
                            <SectionLabel render={<h3 />} className="px-2 pt-3 pb-1">
                                {t(`panel.groups.${group}`)}
                            </SectionLabel>
                            {grouped.map((artifact) => (
                                <ArtifactRow
                                    key={artifact.artifactId}
                                    endpointId={endpointId}
                                    artifact={artifact}
                                    everywhere={everywhere}
                                    now={now}
                                    actions={actions}
                                    selected={selecting ? selected.has(artifact.artifactId) : undefined}
                                />
                            ))}
                        </section>
                    ))
                )}
                {everywhere &&
                    linked.map((link) => (
                        <ErrorBoundary key={link.machineId} label={t('panel.failed')} resetKeys={[link.machineId]}>
                            <LinkedMachineOutput link={link} filters={filters} query={query} now={now} />
                        </ErrorBoundary>
                    ))}
            </ScrollArea>
            {selecting ? (
                <div className="flex h-9 shrink-0 items-center gap-1 border-t border-border pr-1.5 pl-3 text-xs text-text-muted">
                    <span className="grow truncate tabular-nums">
                        {t('panel.selected', { count: picked.length, size: formatBytes(picked.reduce((sum, artifact) => sum + artifact.totalBytes, 0)) })}
                    </span>
                    <Button size="xs" variant="ghost" onClick={() => setSelected(allPicked ? new Set() : new Set(ordered))}>
                        {allPicked ? t('panel.selectNone') : t('panel.selectAll')}
                    </Button>
                    <Button size="xs" variant="danger" disabled={picked.length === 0} onClick={() => setRemovingMany({ artifacts: picked, open: true })}>
                        {t('remove.action')}
                    </Button>
                </div>
            ) : (
                <div className="flex h-9 shrink-0 items-center gap-2 border-t border-border px-3 text-xs text-text-muted">
                    <Icon icon={HardDrive} size={14} className="shrink-0 text-text-faint" />
                    <span className="grow truncate tabular-nums">{t('panel.shown', { count: shown.length, size: formatBytes(shownBytes) })}</span>
                    <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => useUi.getState().setSettings({ open: true, section: 'machines', target: 'machines.machine.storage.output' })}
                    >
                        {t('panel.storage')}
                    </Button>
                </div>
            )}
            {copying !== null && (
                <LazyBoundary>
                    <CopyToProjectDialog
                        endpointId={endpointId}
                        artifact={copying.artifact}
                        request={copying.request}
                        onClose={() => setCopying({ ...copying, request: { ...copying.request, open: false } })}
                    />
                </LazyBoundary>
            )}
            <RemoveArtifactDialog endpointId={endpointId} request={removing} onClose={() => removing !== null && setRemoving({ ...removing, open: false })} />
            <RemoveArtifactsDialog
                endpointId={endpointId}
                request={removingMany}
                onClose={() => removingMany !== null && setRemovingMany({ ...removingMany, open: false })}
                onRemoved={stopSelecting}
            />
        </>
    );
}

/*
 * The Output of the project a linked machine keeps for this one, read straight from that machine, and
 * only while something else holds its link: a list never opens one.
 */
function LinkedMachineOutput({ link, filters, query, now }: { link: RemoteLink; filters: OutputFilters; query: string; now: number }) {
    const { t } = useTranslation('output');
    const endpointId = useEndpointIdOfMachine(link.machineId);
    const answers = useMachineAnswers(endpointId, 'artifact.list');
    const machine = useEndpointLabel(endpointId) ?? link.label;
    const list = useArtifactList(endpointId, { projectId: link.remoteProjectId }, answers);
    const shown = list?.status === 'ready' ? list.artifacts.filter((artifact) => matchesFilters(artifact, filters, query, now)) : NO_ARTIFACTS;
    if (shown.length === 0) {
        return null;
    }
    const label = t('panel.onMachine', { machine });
    return (
        <section className="flex flex-col gap-0.5" aria-label={label}>
            <SectionLabel render={<h3 />} className="px-2 pt-3 pb-1">
                {label}
            </SectionLabel>
            {shown.map((artifact) => (
                <ArtifactRow key={artifact.artifactId} endpointId={endpointId} machineId={link.machineId} artifact={artifact} everywhere now={now} />
            ))}
        </section>
    );
}

interface RowActions {
    copy(artifact: ArtifactSummary): void;
    remove(artifact: ArtifactSummary): void;

    /* A click on the row: opens it, or with Cmd, Ctrl or Shift or while selecting changes the selection. */
    pick(artifact: ArtifactSummary, event: MouseEvent): void;
}

function ArtifactRow({
    endpointId,
    machineId,
    artifact,
    everywhere,
    now,
    actions,
    selected
}: {
    endpointId: string;
    /* Set for a row of another machine of the account. */
    machineId?: string;
    artifact: ArtifactSummary;
    everywhere: boolean;
    now: number;
    actions?: RowActions;

    /* Whether the row is in the selection, undefined while nothing is being selected. */
    selected?: boolean;
}) {
    const { t } = useTranslation('output');
    const maker = artifact.latest.provenance.maker;
    // A drag ends in a project, and on Home there is none on screen.
    const inProject = useProject((s) => s.current !== null);
    const draggable = inProject && machineId === undefined && selected === undefined;
    const open = (): void => void openArtifactFrom({ endpointId, projectId: artifact.projectId, machineId }, artifact.artifactId, artifact.title);

    return (
        <ContextMenu.Root>
            <ContextMenu.Trigger
                render={
                    <button
                        type="button"
                        aria-pressed={selected}
                        className="flex min-w-0 items-start gap-2.5 rounded-md px-2 py-2 text-left select-none hover:bg-surface-hover aria-pressed:bg-surface-active data-popup-open:bg-surface-hover"
                        onClick={(event) => (actions === undefined ? open() : actions.pick(artifact, event.nativeEvent))}
                        draggable={draggable}
                        onDragStart={(event) => draggable && startArtifactDrag(event.dataTransfer, artifact)}
                    />
                }
            >
                {selected === undefined ? <KindTile kind={artifact.kind} /> : <SelectTile selected={selected} />}
                <span className="flex min-w-0 grow flex-col">
                    <span className="truncate text-sm font-medium text-text">{artifact.title}</span>
                    <span className="flex min-w-0 items-center gap-1 text-xs text-text-muted">
                        {everywhere ? (
                            <>
                                <OutputProjectGlyph endpointId={endpointId} projectId={artifact.projectId} />
                                <span className="max-w-28 shrink-0 truncate">{artifact.projectName},</span>
                            </>
                        ) : (
                            <Icon icon={SOURCE_ICONS[maker]} size={12} className="shrink-0 text-text-faint" />
                        )}
                        <span className="truncate">{t('panel.versions', { count: artifact.versionCount })}</span>
                    </span>
                </span>
                <span className="shrink-0 text-xs text-text-faint tabular-nums">{formatMoment(artifact.latest.createdAt, now)}</span>
            </ContextMenu.Trigger>
            <ContextMenu.Popup>
                <ArtifactMenuItems
                    endpointId={endpointId}
                    machineId={machineId}
                    artifact={artifact}
                    version={artifact.latest}
                    pinVersion={null}
                    onOpen={open}
                    onCopy={actions === undefined || !inProject ? undefined : () => actions.copy(artifact)}
                    onRemove={actions === undefined ? undefined : () => actions.remove(artifact)}
                />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

/* Stands in for the kind while selecting, so the row stays one button and nothing interactive nests in it. */
function SelectTile({ selected }: { selected: boolean }) {
    return (
        <span
            aria-hidden="true"
            className={`grid size-8 shrink-0 place-items-center rounded-md ${selected ? 'bg-accent-soft text-accent-text' : 'bg-surface-sunken text-text-faint dark:bg-field dark:inset-ring dark:inset-ring-field-border'}`}
        >
            <Icon icon={selected ? SquareCheck : Square} size={16} />
        </span>
    );
}

function narrowing(filters: OutputFilters): number {
    return [filters.kind, filters.source, filters.routine, filters.date, filters.size].filter((value) => value !== ALL).length;
}

function ScopeLine({ filters, projectId, onReset }: { filters: OutputFilters; projectId: string | null; onReset(): void }) {
    const { t } = useTranslation('output');
    if (!filtersChanged(filters, projectId)) {
        return null;
    }
    const count = narrowing(filters);
    const otherProject = filters.project !== defaultFilters(projectId).project;
    return (
        <div className={`${FILE_TOOLBAR} text-xs text-text-muted`}>
            {otherProject && (
                <>
                    <Icon icon={LayoutGrid} size={12} className="shrink-0 text-text-faint" />
                    <span className="min-w-0 truncate">{t('panel.filter.allProjects')}</span>
                </>
            )}
            {otherProject && count > 0 && (
                <span aria-hidden="true" className="text-text-faint">
                    ·
                </span>
            )}
            {count > 0 && <span className="shrink-0">{t('panel.narrowed', { count })}</span>}
            <span className="grow" />
            <Button size="xs" variant="ghost" onClick={onReset}>
                {t('panel.reset')}
            </Button>
        </div>
    );
}

function FiltersMenu({
    artifacts,
    filters,
    projectId,
    onChange
}: {
    artifacts: readonly ArtifactSummary[];
    filters: OutputFilters;
    projectId: string | null;
    onChange(filters: OutputFilters): void;
}) {
    const { t } = useTranslation('output');
    const routines = routinesOf(artifacts);
    const changed = filtersChanged(filters, projectId);
    const any = t('panel.filter.any');
    const set = (patch: Partial<OutputFilters>): void => onChange({ ...filters, ...patch });
    // The window's project or every project: a row in All projects carries its project's mark, so no other single project is a choice.
    const projectOptions = [
        ...(projectId === null ? [] : [{ value: projectId, label: t('panel.filter.thisProject') }]),
        { value: ALL, label: t('panel.filter.allProjects') }
    ];
    return (
        <Menu.Root>
            <IconButton icon={ListFilter} label={t('panel.filters')} active={changed} render={<Menu.Trigger />} />
            <Menu.Popup align="end" className="min-w-56">
                {projectId !== null && (
                    <FilterSubmenu
                        title={t('panel.filter.project')}
                        label={filters.project === ALL ? t('panel.filter.allProjects') : t('panel.filter.thisProject')}
                        value={filters.project}
                        options={projectOptions}
                        onChange={(project) => set({ project })}
                    />
                )}
                <FilterSubmenu
                    title={t('panel.filter.kind')}
                    label={filters.kind === ALL ? any : t(`kinds.${filters.kind}`)}
                    value={filters.kind}
                    options={[{ value: ALL, label: any }, ...KINDS.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }))]}
                    onChange={(kind) => set({ kind: kind as OutputFilters['kind'] })}
                />
                <FilterSubmenu
                    title={t('panel.filter.source')}
                    label={filters.source === ALL ? any : t(`panel.filter.sources.${filters.source}`)}
                    value={filters.source}
                    options={[{ value: ALL, label: any }, ...SOURCES.map((source) => ({ value: source, label: t(`panel.filter.sources.${source}`) }))]}
                    onChange={(source) => set({ source: source as OutputFilters['source'] })}
                />
                {routines.length > 0 && (
                    <FilterSubmenu
                        title={t('panel.filter.routine')}
                        label={filters.routine === ALL ? any : filters.routine}
                        value={filters.routine}
                        options={[{ value: ALL, label: any }, ...routines.map((routine) => ({ value: routine, label: routine }))]}
                        onChange={(routine) => set({ routine })}
                    />
                )}
                <FilterSubmenu
                    title={t('panel.filter.time')}
                    label={filters.date === ALL ? any : t(`panel.filter.dates.${filters.date}`)}
                    value={filters.date}
                    options={DATES.map((date) => ({ value: date, label: date === ALL ? any : t(`panel.filter.dates.${date}`) }))}
                    onChange={(date) => set({ date: date as OutputFilters['date'] })}
                />
                <FilterSubmenu
                    title={t('panel.filter.size')}
                    label={filters.size === ALL ? any : t(`panel.filter.sizes.${filters.size}`)}
                    value={filters.size}
                    options={SIZES.map((size) => ({ value: size, label: size === ALL ? any : t(`panel.filter.sizes.${size}`) }))}
                    onChange={(size) => set({ size: size as OutputFilters['size'] })}
                />
                <Menu.Separator />
                <Menu.Item disabled={!changed} onClick={() => onChange(defaultFilters(projectId))}>
                    {t('panel.reset')}
                </Menu.Item>
            </Menu.Popup>
        </Menu.Root>
    );
}

function FilterSubmenu({
    title,
    label,
    value,
    options,
    onChange
}: {
    title: string;
    label: string;
    value: string;
    options: readonly { value: string; label: string }[];
    onChange(value: string): void;
}) {
    return (
        <Menu.SubmenuRoot>
            <Menu.SubmenuTrigger>
                <span className="grow">{title}</span>
                <Menu.Hint className="max-w-36 truncate">{label}</Menu.Hint>
            </Menu.SubmenuTrigger>
            <Menu.Popup className="max-h-72 min-w-48 overflow-y-auto">
                <Menu.RadioGroup value={value} onValueChange={(next: string) => onChange(next)}>
                    {options.map((option) => (
                        <Menu.RadioItem key={option.value} value={option.value}>
                            <span className="grow truncate">{option.label}</span>
                        </Menu.RadioItem>
                    ))}
                </Menu.RadioGroup>
            </Menu.Popup>
        </Menu.SubmenuRoot>
    );
}

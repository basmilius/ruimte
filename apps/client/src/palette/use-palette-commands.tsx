import { AgentIcon } from '@adecore/agents-react/providers';
import { Icon, isApplePlatform, skipBuiltInHandler } from '@adecore/ui';
import { isCanvasView, isOpenableView } from '@ruimte/contracts';
import { Blocks, SlidersHorizontal, Zap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { shallow } from 'zustand/shallow';
import { useBrowser } from '@/clients/browser/registry';
import { relayCommand, type Command } from '@/commands/behavior';
import { countCommand } from '@/commands/usage';
import { usePaletteHits } from '@/extensions/palette-sources';
import { appCommands, OPENING_COMMAND_IDS } from '@/palette/app-commands';
import { entryMatches, groupBySection, pageKeywords, type Entry, type PaletteContext, type PaletteModeView } from '@/palette/palette-entries';
import { readRecents, rememberRecent, sortByRecency } from '@/palette/palette-recents';
import { namesSetting, orderBelowJumps, settingsEntries } from '@/palette/palette-settings';
import { PaletteEntryItem } from '@/palette/PaletteEntryItem';
import { openProjectAction } from '@/project/open-actions';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { ViewGlyph } from '@/project/ViewGlyph';
import { revealNode, showView } from '@/project/views';
import { openInNewWindow, wantsNewWindow } from '@/project/windows';
import { findSettings } from '@/settings/find-settings';
import { useDocument } from '@/state/document';
import { useEndpoints } from '@/state/endpoints';
import { useContributions } from '@/state/extension-registry';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useViewNodes } from '@/state/view-nodes';
import { auxWindowId } from '@/state/window-target';
import { NODE_KIND_ICONS } from '@/surface/canvas/node-icons';
import { viewShortcut } from '@/surface/canvas/shortcuts';
import { viewGlyphOf } from '@/surface/cell-view';
import { useOpenEndpoints } from '@/transport/status';

const OPENING_RECENTS = 5;
const OPENING_JUMPS = 8;

const VIRTUAL_CATALOG_THRESHOLD = 200;

export function usePaletteCommands(context: PaletteContext, files: readonly Entry[], enabled: boolean): PaletteModeView<Entry> {
    const { t } = useTranslation(['shell']);
    const { query, close } = context;
    const nodesByView = useViewNodes((all, nodesOf) => new Map(all.map((view) => [view.id, nodesOf(view)])), shallow);
    const views = useDocument((s) => s.views);
    const activeViewId = useDocument((s) => s.activeViewId);
    // The same for what extensions add, so a command that came or went while the palette is open shows at once.
    const extensionCommands = useContributions((s) => s.commands);
    const extensionActions = useContributions((s) => s.slotEntries);
    const projects = useProjectList((s) => s.projects);
    const currentProjectId = useProject((s) => s.current?.projectId ?? null);
    const currentEndpointId = useProject((s) => s.currentEndpointId);
    const endpoints = useEndpoints((s) => s.endpoints);
    const connected = useOpenEndpoints();
    // Only while the palette lists: a page that loads would otherwise redraw it for nothing.
    const pages = useBrowser((s) => (enabled ? s.byKey : null));
    const [recents, setRecents] = useState<string[]>(readRecents);

    const catalog = (() => {
        if (!enabled) {
            return null;
        }
        const pageOf = (id: string, url: string | undefined): string =>
            pageKeywords(url, currentEndpointId === null ? undefined : pages?.[endpointKey(currentEndpointId, id)]);
        const jumps: Entry[] = views.flatMap((view) => {
            if (!isCanvasView(view)) {
                return [];
            }
            const here = view.id === activeViewId;
            const viewNodes = nodesByView.get(view.id) ?? [];
            return viewNodes
                .filter((node) => node.kind !== 'group')
                .map((node) => ({
                    id: `node-${node.id}`,
                    label: node.title,
                    hint: here ? t(`nodeKinds.${node.kind}`) : t('palette.kindInView', { kind: t(`nodeKinds.${node.kind}`), view: view.name }),
                    icon: <Icon icon={NODE_KIND_ICONS[node.kind]} size={14} />,
                    ...(node.kind === 'browser' ? { keywords: pageOf(node.id, node.url) } : {}),
                    here,
                    section: 'jump' as const,
                    run: () => revealNode(node.id)
                }));
        });
        const viewSwitches: Entry[] = views.filter(isOpenableView).map((view, at) => ({
            id: `view-${view.id}`,
            label: view.name ?? '',
            shortcut: viewShortcut(at),
            icon: <ViewGlyph {...viewGlyphOf(view)} />,
            ...(view.kind === 'browser' ? { keywords: pageOf(view.id, view.url) } : {}),
            section: 'views' as const,
            run: () => showView(view.id)
        }));
        /* One list with the machine on the row, rather than a section per machine: a project is
           looked for by its own name, and which daemon it is on is what tells two of them apart. */
        const projectMachines = new Set(projects.map((row) => row.endpointId));
        const switches: Entry[] = projects
            .filter(
                (row) =>
                    // An auxiliary window never leaves its project.
                    auxWindowId() === null &&
                    row.summary.available &&
                    row.summary.scratch !== true &&
                    !(row.summary.projectId === currentProjectId && row.endpointId === currentEndpointId)
            )
            .map(({ endpointId, summary }) => {
                const where = summary.folder;
                const label = endpoints.find((endpoint) => endpoint.id === endpointId)?.label ?? t('start.anotherMachine');
                const machine = connected.includes(endpointId) ? label : t('palette.machineNotConnected', { machine: label });
                return {
                    id: `project-${endpointId}-${summary.projectId}`,
                    label: summary.name,
                    hint: projectMachines.size > 1 ? `${machine} · ${where}` : where,
                    icon: <ProjectGlyph projectId={summary.projectId} endpointId={endpointId} icon={summary.icon} color={summary.color} size={14} />,
                    section: 'projects',
                    run: () => openProjectAction(endpointId, summary.projectId),
                    inNewWindow: () => openInNewWindow(endpointId, summary.projectId)
                };
            });
        const commands = appCommands({ commands: extensionCommands, slotEntries: extensionActions });
        return { jumps, viewSwitches, switches, commands };
    })();

    const hits = usePaletteHits(query, enabled);
    const fromExtensions: readonly Entry[] = hits.map((hit) => ({
        id: `extension:${hit.id}`,
        label: hit.title,
        hint: hit.detail ?? hit.source,
        // Found by the extension's own reasoning, so the palette's match on words never hides it.
        keywords: query,
        icon: <Icon icon={Blocks} size={14} />,
        // A section of their own: under Actions they would stand apart from the commands, as a second group of that name.
        section: 'extensions',
        run: () => {
            close();
            hit.run();
        }
    }));

    const entries: Entry[] = (() => {
        if (catalog === null) {
            return [...fromExtensions];
        }
        const { jumps, viewSwitches, switches, commands } = catalog;
        const asEntry = (command: Command, section: Entry['section']): Entry => ({
            ...command,
            icon: command.agent ? <AgentIcon kind={command.agent} /> : <Icon icon={Zap} size={14} />,
            section
        });
        if (query === '') {
            /* Nothing typed shows what was reached for last, the nodes of the canvas on screen, the
               views and a few featured actions; the rest of the catalog answers to a query. */
            const split = sortByRecency(commands, recents);
            const featured = split.rest.filter((command) => OPENING_COMMAND_IDS.includes(command.id));
            return [
                ...split.recent.slice(0, OPENING_RECENTS).map((command) => asEntry(command, 'recent')),
                ...jumps.filter((entry) => entry.here === true).slice(0, OPENING_JUMPS),
                ...viewSwitches,
                ...featured.map((command) => asEntry(command, 'actions'))
            ];
        }
        /* The file results already answer to the query in the daemon's ranking, so only the other
           sections are filtered. Actions always lead, so a command keeps its place however many
           files share its words, and what extensions found always closes the list. Views go before nodes: every node's hint names
           its view, so its nodes would otherwise bury the view under its own name. */
        const keep = (entry: Entry): boolean => entryMatches(query, entry);
        // The settings dialog opens in the window that has the project, so a row that jumps into it has nothing to open here.
        const found = auxWindowId() === null ? findSettings(query, isApplePlatform()) : [];
        const settings = settingsEntries(found).map((command): Entry => ({
            ...command,
            icon: <Icon icon={SlidersHorizontal} size={14} />,
            section: 'settings'
        }));
        const named = namesSetting(query, settings);
        const actions = commands.map((command) => asEntry(command, 'actions')).filter(keep);
        return [
            ...actions,
            ...viewSwitches.filter(keep),
            ...jumps.filter(keep),
            ...orderBelowJumps({ named, settings, files, rest: switches.filter(keep) }),
            ...fromExtensions
        ];
    })();

    const run = (entry: Entry, newWindow: boolean): void => {
        if (entry.section === 'actions' || entry.section === 'recent') {
            setRecents(rememberRecent(entry.id));
            countCommand(entry.id, 'palette');
        }
        close();
        if ((entry.section === 'actions' || entry.section === 'recent') && relayCommand(entry.id)) {
            return;
        }
        if (newWindow && entry.inNewWindow) {
            entry.inNewWindow();
            return;
        }
        entry.run();
    };

    return {
        groups: groupBySection(entries, (section) => t(`palette.sections.${section}`)),
        virtualized:
            catalog !== null &&
            catalog.jumps.length + catalog.viewSwitches.length + catalog.switches.length + catalog.commands.length > VIRTUAL_CATALOG_THRESHOLD,
        item: (entry, itemProps) => <PaletteEntryItem key={entry.id} entry={entry} itemProps={itemProps} onRun={run} />,
        keyDown: (event, entry) => {
            if (event.key === 'Enter' && entry !== undefined && wantsNewWindow(event)) {
                skipBuiltInHandler(event);
                event.preventDefault();
                run(entry, true);
            }
        },
        empty: t('palette.noMatch')
    };
}

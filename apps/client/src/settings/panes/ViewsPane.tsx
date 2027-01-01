import { Segmented, Select, Switch, Keys, shortcut } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import { SettingsRow, SettingsTabs } from '@adecore/ui/settings';
import { useTranslation } from 'react-i18next';
import { NODE_SORT_THENS, NODE_SORTS, sortHasGroups } from '@/canvas-model/node-sort';
import { RENDER_DISTANCES } from '@/canvas-model/render-distance';
import { useCaptureAbility, type CaptureAbility } from '@/capture/availability';
import { CaptureFolderRow } from '@/capture/CaptureFolderRow';
import { canSwipeBetweenPages } from '@/desktop/bridge';
import { SettingsSection } from '@/machines/SettingsSection';
import { NodeSizeSection } from '@/settings/NodeSizeSection';
import { useTargetTab } from '@/settings/use-target-tab';
import { CAPTURE_FPS_CHOICES, CAPTURE_OPENS_ON, CAPTURE_SCALES, useSettings } from '@/state/settings';
import { SettingSwitchRow } from '@/surface/SettingSwitchRow';

type ViewTab = 'canvas' | 'drawing' | 'browser' | 'capture';

const MOD_HELD = shortcut('Mod');

/* The tab that holds the row a search result names, by the prefix of its id. New node sizes live on a canvas. */
function tabOfTarget(target: string | null): ViewTab | null {
    if (target === null) {
        return null;
    }

    if (target.startsWith('views.drawing.')) {
        return 'drawing';
    }

    if (target.startsWith('views.browser.')) {
        return 'browser';
    }

    if (target.startsWith('views.capture.')) {
        return 'capture';
    }

    return target.startsWith('views.') ? 'canvas' : null;
}

function CanvasTab() {
    const { t } = useTranslation('settings');
    const renderDistance = useSettings((s) => s.canvasRenderDistance);
    const nodeSort = useSettings((s) => s.sidebarNodeSort);
    const nodeSortThen = useSettings((s) => s.sidebarNodeSortThen);
    const update = useSettings((s) => s.update);

    return (
        <>
            <SettingsSection>
                <SettingSwitchRow id="views.canvas.minimap" setting="canvasMinimap" />
                <SettingsRow
                    searchId="views.canvas.sidebarSort"
                    label={t('views.canvas.sidebarSort.label')}
                    description={t('views.canvas.sidebarSort.description')}
                    control={
                        <Select
                            value={nodeSort}
                            label={t('views.canvas.sidebarSort.label')}
                            align="end"
                            items={NODE_SORTS.map((value) => ({ value, label: t(`views.canvas.sidebarSort.options.${value}`) }))}
                            onValueChange={(value) => update({ sidebarNodeSort: value })}
                        />
                    }
                />
                {sortHasGroups(nodeSort) && (
                    <SettingsRow
                        searchId="views.canvas.sidebarSortThen"
                        label={t('views.canvas.sidebarSortThen.label')}
                        description={t('views.canvas.sidebarSortThen.description')}
                        control={
                            <Select
                                value={nodeSortThen}
                                label={t('views.canvas.sidebarSortThen.label')}
                                align="end"
                                items={NODE_SORT_THENS.map((value) => ({ value, label: t(`views.canvas.sidebarSortThen.options.${value}`) }))}
                                onValueChange={(value) => update({ sidebarNodeSortThen: value })}
                            />
                        }
                    />
                )}
            </SettingsSection>
            {/* Read by every window on this computer, so it carries the computer's tag apart from the map above. */}
            <SettingsSection scope="computer">
                <SettingsRow
                    searchId="views.canvas.renderDistance"
                    label={t('views.canvas.renderDistance.label')}
                    description={t('views.canvas.renderDistance.description')}
                    control={
                        <Segmented
                            value={renderDistance}
                            options={RENDER_DISTANCES.map((id) => ({ id, label: t(`views.canvas.renderDistance.options.${id}`) }))}
                            label={t('views.canvas.renderDistance.label')}
                            onValueChange={(value) => update({ canvasRenderDistance: value })}
                        />
                    }
                />
                <SettingSwitchRow id="views.canvas.chatsOnSight" setting="canvasChatsConnectOnSight" />
            </SettingsSection>
            <NodeSizeSection />
        </>
    );
}

function DrawingTab() {
    const { t } = useTranslation('settings');
    const drawingSnap = useSettings((s) => s.drawingSnap);
    const update = useSettings((s) => s.update);

    return (
        <SettingsSection>
            <SettingsRow
                searchId="views.drawing.snap"
                label={t('views.drawing.snap.label')}
                description={t('views.drawing.snap.description')}
                control={
                    <>
                        <Keys shortcut={MOD_HELD} then={t('gesture.drag')} />
                        <Switch checked={drawingSnap} onCheckedChange={(checked) => update({ drawingSnap: checked })} label={t('views.drawing.snap.label')} />
                    </>
                }
            />
        </SettingsSection>
    );
}

/*
 * A screenshot or a recording of Ruimte itself, of the window, a view or a node, so it sits beside the kinds of
 * view rather than in a section of its own. Every desktop app has it; the rows of a recording only where the
 * shell can record.
 */
function CaptureTab({ screenshot, video }: CaptureAbility) {
    const { t } = useTranslation('settings');
    const fps = useSettings((s) => s.captureFps);
    const scale = useSettings((s) => s.captureScale);
    const opensOn = useSettings((s) => s.captureOpensOn);
    const update = useSettings((s) => s.update);

    return (
        <SettingsSection>
            {screenshot && video && (
                <SettingsRow
                    searchId="views.capture.opensOn"
                    label={t('views.capture.opensOn.label')}
                    description={t('views.capture.opensOn.description')}
                    control={
                        <Segmented
                            value={opensOn}
                            options={CAPTURE_OPENS_ON.map((id) => ({ id, label: t(`views.capture.opensOn.options.${id}`) }))}
                            label={t('views.capture.opensOn.label')}
                            onValueChange={(value) => update({ captureOpensOn: value })}
                        />
                    }
                />
            )}
            <CaptureFolderRow />
            {video && (
                <>
                    <SettingsRow
                        searchId="views.capture.fps"
                        label={t('views.capture.fps.label')}
                        description={t('views.capture.fps.description')}
                        control={
                            <Segmented
                                value={String(fps)}
                                options={CAPTURE_FPS_CHOICES.map((value) => ({ id: String(value), label: formatNumber(value) }))}
                                label={t('views.capture.fps.label')}
                                onValueChange={(value) => update({ captureFps: CAPTURE_FPS_CHOICES.find((choice) => String(choice) === value) ?? 60 })}
                            />
                        }
                    />
                    <SettingsRow
                        searchId="views.capture.scale"
                        label={t('views.capture.scale.label')}
                        description={t('views.capture.scale.description')}
                        control={
                            <Segmented
                                value={scale}
                                options={CAPTURE_SCALES.map((id) => ({ id, label: t(`views.capture.scale.options.${id}`) }))}
                                label={t('views.capture.scale.label')}
                                onValueChange={(value) => update({ captureScale: value })}
                            />
                        }
                    />
                </>
            )}
            <SettingSwitchRow id="views.capture.copyAfter" setting="captureCopyAfter" />
        </SettingsSection>
    );
}

/*
 * A tab per kind of view: a canvas, a drawing, a browser page. Zoom, locks and layouts act on the
 * canvas that is open, so they stay in the dock and the palette instead of here.
 */
export function ViewsPane() {
    const { t } = useTranslation('settings');
    const capture = useCaptureAbility();
    // A browser page has one setting, and only where the trackpad can swipe; elsewhere its tab would be empty.
    const tabs: readonly ViewTab[] = [
        'canvas',
        'drawing',
        ...(canSwipeBetweenPages() ? (['browser'] as const) : []),
        ...(capture.screenshot || capture.video ? (['capture'] as const) : [])
    ];
    const [tab, setTab] = useTargetTab(tabOfTarget, 'canvas');

    return (
        <>
            <SettingsTabs value={tab} tabs={tabs.map((id) => ({ id, label: t(`views.${id}.title`) }))} label={t('views.tabs')} onValueChange={setTab} />
            {tab === 'canvas' && <CanvasTab />}
            {tab === 'drawing' && <DrawingTab />}
            {tab === 'browser' && (
                <SettingsSection>
                    <SettingSwitchRow id="views.browser.swipe" setting="browserSwipe" />
                </SettingsSection>
            )}
            {tab === 'capture' && <CaptureTab screenshot={capture.screenshot} video={capture.video} />}
        </>
    );
}

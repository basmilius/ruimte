import { runtimeModeHint, runtimeModeLabel } from '@adecore/agents-react/chat';
import { Pill, Tooltip } from '@adecore/ui';
import { ComputerIndicator } from '@/computer/ComputerIndicator';
import { DesignActions } from '@/design/DesignActions';
import { DeviceToolbar } from '@/devices/DeviceBody';
import { TerminalDictationButton } from '@/dictation/TerminalDictationButton';
import { BrowserToolbar } from '@/nodes/BrowserBody';
import { ForkPill } from '@/nodes/ForkPill';
import { PlanPill } from '@/plan/PlanPill';
import { hostIdOf, modeOf } from '@/shell/view-toolbar';
import { placeOfView } from '@/state/design-chat';
import { isLooseView, type CellView } from '@/surface/cell-view';
import { useNodeHost } from '@/surface/nodes/node-host';
import { useFileToolbarSlot } from '@/surface/panels/file-toolbar-slot';
import { SessionPorts } from '@/terminal/SessionPorts';

/* The controls of a view that `useHasViewToolbar` says has any; that hook is the one place that decides. */
export function ViewToolbar({ view, focused }: { view: CellView; focused: boolean }) {
    const host = useNodeHost(hostIdOf(view));
    const { mount } = useFileToolbarSlot();

    // The active renderer of a file, a diagram or an artifact portals its controls up into this slot after the body mounts.
    if (isLooseView(view) || view.kind === 'file' || view.kind === 'diagram' || view.kind === 'artifact') {
        return <div ref={mount} className="flex min-w-0 grow items-center justify-end gap-1" />;
    }
    if (view.kind === 'browser') {
        return (
            <div className="flex min-w-0 grow items-center gap-2">
                <BrowserToolbar id={view.id} focused={focused} />
            </div>
        );
    }
    if (view.kind === 'device') {
        return (
            <div className="flex min-w-0 grow items-center justify-end gap-2">
                <DeviceToolbar id={view.id} />
            </div>
        );
    }
    if (view.kind === 'chat' || view.kind === 'design') {
        return (
            <div className="flex min-w-0 grow items-center gap-1.5">
                <ForkPill chatId={view.id} />
                <PlanPill chatId={view.id} />
                <ComputerIndicator nodeId={view.id} />
                {view.kind === 'design' && <DesignActions design={placeOfView(view)} />}
            </div>
        );
    }
    const mode = modeOf(host);
    return (
        <div className="flex min-w-0 grow items-center gap-1.5">
            <SessionPorts id={view.id} />
            {mode && (
                <Tooltip label={runtimeModeHint(mode)}>
                    <Pill>{runtimeModeLabel(mode)}</Pill>
                </Tooltip>
            )}
            <div className="ml-auto flex shrink-0 items-center">
                <ComputerIndicator nodeId={view.id} />
                <TerminalDictationButton terminalId={view.id} />
            </div>
        </div>
    );
}

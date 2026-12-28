import type { ProjectView } from '@ruimte/contracts';
import { DeviceBody, DevicePlate } from '@/devices/DeviceBody';
import type { NodeBodyProps } from '@/registry/node-kinds';

export function DeviceNodeBody({ id, live, renderBody }: NodeBodyProps) {
    return live && renderBody ? <DeviceBody id={id} /> : <DevicePlate id={id} />;
}

export function DeviceViewBody({ view }: { view: ProjectView }) {
    return <DeviceBody id={view.id} />;
}

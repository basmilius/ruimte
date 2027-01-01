import { deviceReferenceOf, type ProjectCanvasView, type ProjectNode } from '@ruimte/contracts';
import { FAKE_SIMULATOR } from './fake-devices';

export function phoneCanvas(machine?: string): ProjectCanvasView {
    const phone: ProjectNode = {
        id: 'phone',
        kind: 'device',
        title: FAKE_SIMULATOR.name,
        x: 0,
        y: 0,
        w: 420,
        h: 860,
        device: deviceReferenceOf(FAKE_SIMULATOR),
        ...(machine === undefined ? {} : { machine })
    };
    return { kind: 'canvas', id: 'main', name: 'Main', nodes: [phone], texts: [], edges: [], layouts: [] };
}

import { expect, test } from 'bun:test';
import { modelMimeOf } from '@/chat/model-attachment';

function text(value: string): Uint8Array {
    return new TextEncoder().encode(value);
}

test('a model type the response names is taken as it is', () => {
    expect(modelMimeOf(text('anything'), 'model/stl')).toBe('model/stl');
});

test('a blob without a model type of its own is told apart by its bytes', () => {
    const glb = text('glTF\u0002\u0000\u0000\u0000');
    expect(modelMimeOf(glb, 'application/octet-stream')).toBe('model/gltf-binary');
    expect(modelMimeOf(glb, '')).toBe('model/gltf-binary');
});

test('bytes of no model are none, whatever else they are called', () => {
    expect(modelMimeOf(text('\u0089PNG\r\n\u001a\n'), 'image/png')).toBeNull();
});

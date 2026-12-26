import { basenameOf } from '@/paths/file-path';
import { extensionOf } from '@/surface/panels/file-kind';
import type { FileInfo } from '../../../../packages/extension/client';

export function fileInfoOf(path: string): FileInfo {
    const name = basenameOf(path);

    return { path, name, extension: extensionOf(name) };
}

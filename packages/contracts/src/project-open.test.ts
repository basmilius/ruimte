import { expect, test } from 'bun:test';
import { ProjectOpenPayloadSchema } from './project.ts';

test('a project is opened by id or folder', () => {
    for (const payload of [{}, { name: 'Loose' }, { folder: '' }]) {
        expect(ProjectOpenPayloadSchema.safeParse(payload).success).toBe(false);
    }
    expect(ProjectOpenPayloadSchema.safeParse({ projectId: 'existing' }).success).toBe(true);
    expect(ProjectOpenPayloadSchema.safeParse({ folder: '/repo', createFolder: true }).success).toBe(true);
});

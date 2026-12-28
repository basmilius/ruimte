import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { builtInSkill, RuimteSkills, SKILLS_RECORD } from './ruimte-skills.ts';
import { MemorySkillDisk } from './skill-disk-test-helpers.ts';

const ROOT = '/home/r/skills';
const RECORD = at(SKILLS_RECORD);

/* A path under the skills folder as this platform writes it, which the daemon's own paths are. */
function at(...parts: string[]): string {
    return join(ROOT, ...parts);
}

const SKETCH = builtInSkill('sketch', {
    'SKILL.md': '---\nname: ruimte-sketch\ndescription: Draws a sketch.\n---\n\nDraw it.',
    'reference/shapes.md': 'Boxes and lines.'
});

function recordOf(disk: MemorySkillDisk): unknown {
    return JSON.parse(disk.files.get(RECORD) ?? 'null');
}

async function placed(disk: MemorySkillDisk, skills = [SKETCH]): Promise<RuimteSkills> {
    const shelf = new RuimteSkills(ROOT, skills, disk);
    await shelf.place();

    return shelf;
}

describe('the skills Ruimte ships', () => {
    test('land in a folder each, which the record names, with a path to their instructions', async () => {
        const disk = new MemorySkillDisk();
        const shelf = await placed(disk);

        expect(disk.folder(at('ruimte-sketch'))).toEqual(SKETCH.files);
        expect(recordOf(disk)).toEqual({ folders: ['ruimte-sketch'] });
        expect(shelf.placed()).toEqual([{ skill: SKETCH, path: at('ruimte-sketch', 'SKILL.md') }]);
        expect(shelf.folder()).toBe(ROOT);
    });

    test('are written again where a file differs or one was added, and left alone where nothing did', async () => {
        const disk = new MemorySkillDisk();
        await placed(disk);
        disk.files.set(at('ruimte-sketch', 'SKILL.md'), 'edited by hand');
        disk.files.set(at('ruimte-sketch', 'extra.md'), 'left over');

        await placed(disk);

        expect(disk.folder(at('ruimte-sketch'))).toEqual(SKETCH.files);

        disk.failing.add('replaceFolder');
        disk.failing.add('writeText');
        const unchanged = await placed(disk);

        expect(unchanged.placed()[0]!.path).toBe(at('ruimte-sketch', 'SKILL.md'));
    });

    test('that left Ruimte are removed, and only the folders the record names', async () => {
        const disk = new MemorySkillDisk();
        await placed(disk);
        disk.files.set(at('mine', 'SKILL.md'), 'written by a person');
        disk.files.set(RECORD, JSON.stringify({ folders: ['ruimte-sketch', '../mine'] }));

        await placed(disk, []);

        expect(disk.folder(at('ruimte-sketch'))).toEqual({});
        expect(disk.folder(at('mine'))).toEqual({ 'SKILL.md': 'written by a person' });
        expect(recordOf(disk)).toEqual({ folders: [] });
    });

    test('that left Ruimte and would not go stay in the record, so the next start removes them', async () => {
        const disk = new MemorySkillDisk();
        await placed(disk);
        disk.failing.add('remove');

        await placed(disk, []);

        expect(recordOf(disk)).toEqual({ folders: ['ruimte-sketch'] });

        disk.failing.delete('remove');
        await placed(disk, []);

        expect(disk.folder(at('ruimte-sketch'))).toEqual({});
        expect(recordOf(disk)).toEqual({ folders: [] });
    });

    test('never take over a folder of their name the daemon did not write, and hand their text instead', async () => {
        const disk = new MemorySkillDisk();
        disk.files.set(at('ruimte-sketch', 'SKILL.md'), 'written by a person');

        const shelf = await placed(disk);

        expect(disk.folder(at('ruimte-sketch'))).toEqual({ 'SKILL.md': 'written by a person' });
        expect(shelf.placed()).toEqual([{ skill: SKETCH, path: null }]);
        expect(shelf.folder()).toBeNull();
    });

    test('that fail to write are left without a path, and the start goes on', async () => {
        const disk = new MemorySkillDisk();
        disk.failing.add('replaceFolder');

        const shelf = await placed(disk);

        expect(shelf.placed()).toEqual([{ skill: SKETCH, path: null }]);
        expect(recordOf(disk)).toEqual({ folders: ['ruimte-sketch'] });

        disk.failing.delete('replaceFolder');

        expect((await placed(disk)).placed()[0]!.path).toBe(at('ruimte-sketch', 'SKILL.md'));
    });

    test('are placed beside one whose folder does not read, which is written again only when it is the daemon own', async () => {
        const paint = builtInSkill('paint', { 'SKILL.md': '---\nname: ruimte-paint\ndescription: Paints.\n---\n\nPaint it.' });
        const disk = new MemorySkillDisk();
        disk.unreadable.add(at('ruimte-sketch'));

        const shelf = await placed(disk, [SKETCH, paint]);

        expect(shelf.placed().map((entry) => entry.path)).toEqual([null, at('ruimte-paint', 'SKILL.md')]);
        expect(recordOf(disk)).toEqual({ folders: ['ruimte-paint'] });

        disk.files.set(RECORD, JSON.stringify({ folders: ['ruimte-paint', 'ruimte-sketch'] }));

        expect((await placed(disk, [SKETCH, paint])).placed()[0]!.path).toBe(at('ruimte-sketch', 'SKILL.md'));
        expect(disk.folder(at('ruimte-sketch'))).toEqual(SKETCH.files);
    });
});

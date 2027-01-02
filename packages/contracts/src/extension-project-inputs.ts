import { DrawingEditSchema } from '@adecore/drawing';
import { z } from 'zod';
import { CHAT_SEARCH_MAX_HITS } from './chat-search.ts';
import { DiagramEdgeSchema, DiagramGroupSchema, DiagramMetaSchema, DiagramNodeSchema } from './diagram-host.ts';
import { EXTENSION_ACTION_INPUTS } from './extension-actions.ts';
import {
    EXTENSION_FIND_MAX_LIMIT,
    EXTENSION_SEARCH_MAX_LIMIT,
    fileExtensionsProblem,
    isUint8Array,
    EXTENSION_TERMINAL_TEXT_MAX,
    writeBytesProblem
} from './extension-client.ts';
import { optionProblem, optionsAt, unknownOptionMessage, withoutUndefined } from './extension-options.ts';
import { ExtensionFileProblemsSchema, ExtensionProblemSchema } from './extension-problems.ts';
import { extensionCallAction, type ExtensionActionCall, type ExtensionServerProjectCall } from './extension-project-calls.ts';
import { NODE_ACCENT_NAMES } from './node-accents.ts';

/*
 * The arguments of each call of `ProjectApi`, held the same by the machine and by both test hosts, so a wrong one throws the
 * same way wherever an extension runs. A call that is one of the machine's actions is not here: the schema of that action
 * (`EXTENSION_ACTION_INPUTS`) holds it. Every options object is strict, so a misspelled option is told rather than dropped. A ref is
 * not, since a `NodeInfo` is handed over as the ref of its node.
 */
const RefSchema = z.object({ id: z.string().min(1) });

/* Words a person reads, written out or a key of `locales/`, whose own length only shows once it is read. */
function textUpTo(length: number) {
    return z.union([
        z.string().trim().min(1).max(length),
        z.strictObject({ t: z.string().min(1).max(200), values: z.record(z.string(), z.union([z.string(), z.number()])).optional() })
    ]);
}

const path = z.string().min(1);
const name = z.string().trim().min(1).max(200);
// As long as the actions of a view take a name (`MAX_TITLE_LENGTH` of `@ruimte/actions`).
const viewName = z.string().trim().min(1).max(120);
// How often a drawing or a diagram was written.
const rev = z.number().int().nonnegative();
const at = z.number().finite();
const size = z.number().finite().positive();
const place = { beside: RefSchema.optional(), view: RefSchema.optional() };
const dataVersion = z.number().int().positive().optional();
const mode = z.enum(['supervised', 'auto-accept-edits', 'auto', 'full-access']);
const modelSettings = { model: z.string().trim().min(1).max(200).optional(), effort: z.string().trim().min(1).max(64).optional() };
const runOptions = z.strictObject({ context: z.array(z.string()).optional(), provider: z.string().min(1).optional() });
const versioned = z.strictObject({ version: z.boolean().optional() });
const repository = path.optional();
const inRepository = z.strictObject({ repository }).optional();
const revision = z.string().min(1).max(1024);
const gitPaths = z.array(path).min(1).max(1000);
// Which files a look goes over, for `files.find` and `files.search` alike.
const picked = {
    folder: path.optional(),
    globs: z.array(z.string().min(1).max(512)).max(50).optional(),
    extensions: z.array(z.string().min(1).max(64)).max(50).optional()
};
// The same ids a manifest lists under `provides`.
const provided = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

/* A chat goes to one place: on a canvas, in another project, or where the extension draws it. */
function chatPlaceProblem({
    view,
    beside,
    folder,
    hidden,
    worktree
}: Partial<Record<'view' | 'beside' | 'folder' | 'hidden' | 'worktree', unknown>>): string | null {
    if (folder !== undefined && hidden === true) {
        return 'name folder or hidden, not both';
    }

    if ((folder !== undefined || hidden === true) && (view !== undefined || beside !== undefined)) {
        return `a chat with ${hidden === true ? 'hidden' : 'folder'} stands on no canvas, so leave out view and beside`;
    }

    return folder !== undefined && worktree !== undefined ? 'a worktree is one of the project in front, so leave out folder' : null;
}

const INPUTS: Readonly<Record<Exclude<ExtensionServerProjectCall, ExtensionActionCall>, z.ZodTuple>> = {
    'files.readText': z.tuple([path, versioned.optional()]),
    'files.readBytes': z.tuple([path, versioned.optional()]),
    'files.write': z.tuple([path, z.string(), z.strictObject({ version: z.string().min(1).optional() }).optional()]),
    // `writeBytesProblem` holds the bytes and the options, in words the author reads.
    'files.writeBytes': z.tuple([path, z.custom<Uint8Array>(isUint8Array), z.unknown().optional()]),
    'files.list': z.tuple([path]),
    'files.find': z.tuple([
        z
            .strictObject({
                ...picked,
                limit: z.number().int().positive().max(EXTENSION_FIND_MAX_LIMIT).optional()
            })
            .optional()
    ]),
    'files.search': z.tuple([
        z.string().trim().min(1),
        z
            .strictObject({
                ...picked,
                regex: z.boolean().optional(),
                caseSensitive: z.boolean().optional(),
                wholeWord: z.boolean().optional(),
                limit: z.number().int().positive().max(EXTENSION_SEARCH_MAX_LIMIT).optional()
            })
            .optional()
    ]),
    'files.createFolder': z.tuple([path]),
    'files.rename': z.tuple([path, path]),
    'files.remove': z.tuple([path]),
    'files.watch': z.tuple([path, z.unknown().optional()]),
    'git.status': z.tuple([z.strictObject({ repository }).optional()]),
    'git.repositories': z.tuple([]),
    'git.diff': z.tuple([path, z.strictObject({ repository, staged: z.boolean().optional() }).optional()]),
    'git.log': z.tuple([z.strictObject({ repository, path: path.optional(), limit: z.number().int().positive().max(1000).optional() }).optional()]),
    'git.refs': z.tuple([inRepository]),
    'git.tags': z.tuple([inRepository]),
    'git.blob': z.tuple([path, z.strictObject({ repository, at: revision.optional() }).optional()]),
    'git.compare': z.tuple([
        revision,
        revision,
        z.strictObject({ repository, tips: z.boolean().optional(), path: path.optional(), limit: z.number().int().positive().max(1000).optional() }).optional()
    ]),
    'git.stage': z.tuple([gitPaths, inRepository]),
    'git.unstage': z.tuple([gitPaths, inRepository]),
    'git.commit': z.tuple([z.string().trim().min(1), z.strictObject({ repository, paths: gitPaths.optional() }).optional()]),
    'git.createBranch': z.tuple([revision, z.strictObject({ repository, from: revision.optional() }).optional()]),
    'git.fetch': z.tuple([inRepository]),
    'worktrees.create': z.tuple([revision, z.strictObject({ repository, base: revision.optional() }).optional()]),
    'canvas.nodes': z.tuple([z.strictObject({ view: RefSchema.optional() }).optional()]),
    'canvas.texts': z.tuple([z.strictObject({ view: RefSchema.optional() }).optional()]),
    'canvas.ownNodes': z.tuple([z.strictObject({ type: z.string().min(1).optional() }).optional()]),
    'canvas.createNote': z.tuple([
        z.string(),
        z.strictObject({ ...place, title: z.string().max(200).optional(), color: z.enum(NODE_ACCENT_NAMES).optional() }).optional()
    ]),
    'canvas.createFile': z.tuple([path, z.strictObject(place).optional()]),
    'canvas.createBrowser': z.tuple([z.string().min(1), z.strictObject(place).optional()]),
    'canvas.createNode': z.tuple([
        z.string().min(1),
        z.strictObject({ ...place, title: z.string().max(200).optional(), data: z.unknown().optional(), dataVersion }).optional()
    ]),
    'canvas.update': z.tuple([
        RefSchema,
        z
            .strictObject({
                title: name.optional(),
                x: at.optional(),
                y: at.optional(),
                width: size.optional(),
                height: size.optional(),
                color: z.enum(NODE_ACCENT_NAMES).nullable().optional(),
                data: z.unknown().optional(),
                version: z.string().min(1).max(200).optional(),
                dataVersion
            })
            // Data already stored would count as migrated to a shape it does not have. With the data, whoever writes it holds the node to its owner.
            .refine((patch) => patch.dataVersion === undefined || patch.data !== undefined, 'dataVersion goes along with the data it is the shape of')
    ]),
    'canvas.writeNote': z.tuple([RefSchema, z.string()]),
    'canvas.arrange': z.tuple([z.array(RefSchema), z.enum(['row', 'column', 'grid'])]),
    'canvas.group': z.tuple([z.array(RefSchema)]),
    'canvas.link': z.tuple([RefSchema, RefSchema]),
    'canvas.unlink': z.tuple([RefSchema, RefSchema]),
    'canvas.createText': z.tuple([z.string().trim().min(1), z.strictObject(place).optional()]),
    'canvas.updateText': z.tuple([
        RefSchema,
        z.strictObject({
            text: z.string().trim().min(1).optional(),
            x: at.optional(),
            y: at.optional(),
            color: z.enum(NODE_ACCENT_NAMES).nullable().optional()
        })
    ]),
    'canvas.duplicate': z.tuple([RefSchema]),
    // As many as `canvas.moveToView` of the actions takes in one go.
    'canvas.moveToView': z.tuple([z.array(RefSchema).min(1).max(100), RefSchema, z.strictObject({ dropLines: z.boolean().optional() }).optional()]),
    'views.list': z.tuple([]),
    'views.create': z.tuple([
        z.discriminatedUnion('kind', [
            z.strictObject({ kind: z.enum(['canvas', 'drawing', 'diagram', 'subheader']), name: viewName }),
            z.strictObject({ kind: z.literal('separator') }),
            z.strictObject({ kind: z.literal('file'), path, name: viewName.optional() }),
            z.strictObject({ kind: z.literal('browser'), url: z.string().trim().min(1).max(8192), name: viewName.optional() }),
            z.strictObject({ kind: z.literal('database'), connection: RefSchema, table: path, schema: path.optional(), name: viewName.optional() })
        ])
    ]),
    'views.rename': z.tuple([RefSchema, viewName]),
    'views.duplicate': z.tuple([RefSchema]),
    'views.setIcon': z.tuple([RefSchema, z.string().min(1).nullable()]),
    'drawings.read': z.tuple([RefSchema]),
    'drawings.edit': z.tuple([RefSchema, DrawingEditSchema.extend({ rev })]),
    'diagrams.read': z.tuple([RefSchema]),
    'diagrams.write': z.tuple([
        RefSchema,
        z.strictObject({
            rev,
            ...DiagramMetaSchema.shape,
            nodes: z.array(z.strictObject(DiagramNodeSchema.shape)),
            groups: z.array(z.strictObject(DiagramGroupSchema.shape)),
            edges: z.array(z.strictObject(DiagramEdgeSchema.shape))
        })
    ]),
    'chats.list': z.tuple([]),
    'chats.read': z.tuple([RefSchema, z.strictObject({ since: z.number().int().nonnegative().optional() }).optional()]),
    'chats.send': z.tuple([RefSchema, z.string().min(1)]),
    // As long as `chat.search` takes a query, and as many hits as it gives.
    'chats.search': z.tuple([
        z.string().trim().min(1).max(256),
        z.strictObject({ limit: z.number().int().positive().max(CHAT_SEARCH_MAX_HITS).optional() }).optional()
    ]),
    'chats.turnDiff': z.tuple([RefSchema, RefSchema]),
    'chats.stop': z.tuple([RefSchema]),
    'chats.unqueue': z.tuple([RefSchema, RefSchema]),
    'chats.configure': z.tuple([
        RefSchema,
        z.strictObject(modelSettings).refine(({ model, effort }) => model !== undefined || effort !== undefined, 'name a model, an effort or both')
    ]),
    'chats.compact': z.tuple([RefSchema]),
    'chats.fork': z.tuple([RefSchema, z.strictObject({ after: RefSchema.optional(), title: viewName.optional() }).optional()]),
    'chats.summarize': z.tuple([RefSchema]),
    'plans.list': z.tuple([RefSchema]),
    'plans.read': z.tuple([RefSchema, z.strictObject({ plan: RefSchema.optional() }).optional()]),
    'agents.list': z.tuple([]),
    'agents.run': z.tuple([z.string().min(1), runOptions.optional()]),
    'agents.stream': z.tuple([z.string().min(1), runOptions, z.number().int()]),
    'agents.start': z.tuple([
        z
            .strictObject({
                ...place,
                prompt: z.string().optional(),
                provider: z.string().min(1).optional(),
                ...modelSettings,
                title: z.string().max(200).optional(),
                mode: mode.optional(),
                worktree: z.union([z.literal(true), z.strictObject({ branch: revision.optional(), base: revision.optional(), repository })]).optional(),
                folder: path.optional(),
                hidden: z.boolean().optional()
            })
            .superRefine((options, context) => {
                const problem = chatPlaceProblem(options);

                if (problem !== null) {
                    context.addIssue({ code: 'custom', message: problem });
                }
            })
            .optional()
    ]),
    'terminals.read': z.tuple([RefSchema]),
    'terminals.open': z.tuple([
        z
            .strictObject({
                beside: place.beside,
                command: z.string().trim().min(1).max(EXTENSION_TERMINAL_TEXT_MAX).optional(),
                profile: provided.optional(),
                title: name.optional(),
                cwd: path.optional()
            })
            .refine(({ command, profile }) => command === undefined || profile === undefined, 'name a command or a profile, not both')
            .optional()
    ]),
    'terminals.write': z.tuple([RefSchema, z.string().min(1).max(EXTENSION_TERMINAL_TEXT_MAX)]),
    'terminals.stop': z.tuple([RefSchema]),
    'terminals.close': z.tuple([RefSchema]),
    'processes.list': z.tuple([z.strictObject({ limit: z.number().int().min(1).max(20).optional() }).optional()]),
    'processes.alerts': z.tuple([]),
    'usage.summary': z.tuple([z.strictObject({ from: z.iso.date().optional(), to: z.iso.date().optional() }).optional()]),
    'usage.limits': z.tuple([]),
    'providers.list': z.tuple([]),
    'database.connections': z.tuple([]),
    'database.query': z.tuple([RefSchema, z.string().min(1)]),
    'context.read': z.tuple([z.strictObject({ nodes: z.array(RefSchema).max(100).optional(), view: RefSchema.optional() })]),
    'notifications.send': z.tuple([
        z.strictObject({
            title: textUpTo(100),
            body: textUpTo(300),
            opens: z.union([RefSchema, z.strictObject({ panel: z.string().min(1).max(200) })]).optional()
        })
    ]),
    // Without a bound: a linter that finds too much made no mistake in its call, so the machine answers `limit`.
    'problems.report': z.tuple([
        provided,
        z.array(z.strictObject({ ...ExtensionFileProblemsSchema.shape, problems: z.array(z.strictObject(ExtensionProblemSchema.shape)) }))
    ]),
    'problems.clear': z.tuple([provided])
};

/* What the schema says in fewer words than the author needs. */
function problemOf(call: string, args: readonly unknown[]): string | null {
    if (call === 'files.writeBytes') {
        return writeBytesProblem(args[1], args[2]) ?? optionProblem(call, args[2], { replace: true, version: true });
    }

    const options = call === 'files.find' ? args[0] : call === 'files.search' ? args[1] : undefined;
    const { extensions } = (options as { extensions?: unknown } | null | undefined) ?? {};

    return extensions === undefined ? null : fileExtensionsProblem(call, extensions);
}

/*
 * The arguments of a call as the machine takes them, or why it takes others: the extension's mistake, which it hears as a throw.
 * One more argument than the call has is dropped, as JavaScript does.
 */
export function parseExtensionProjectArgs(
    call: ExtensionServerProjectCall,
    given: readonly unknown[]
): { ok: true; args: unknown[] } | { ok: false; message: string } {
    const args = given.map(withoutUndefined);
    const mapped = extensionCallAction(call, args);

    if (mapped !== null) {
        const schema = EXTENSION_ACTION_INPUTS[mapped.action];
        const parsed = schema.safeParse(mapped.input);

        return parsed.success ? { ok: true, args } : { ok: false, message: wrongArgument(call, schema, parsed.error.issues, false) };
    }

    const problem = problemOf(call, args);

    if (problem !== null) {
        return { ok: false, message: problem };
    }

    const schema = INPUTS[call as keyof typeof INPUTS];
    const parsed = schema.safeParse(args.slice(0, schema.def.items.length));

    return parsed.success ? { ok: true, args: parsed.data as unknown[] } : { ok: false, message: wrongArgument(call, schema, parsed.error.issues, true) };
}

/* Why `git.openDiff` cannot take these arguments, which are those of `git.diff`, or null. */
export function openDiffProblem(path: unknown, options: unknown): string | null {
    const parsed = parseExtensionProjectArgs('git.diff', options === undefined ? [path] : [path, options]);

    return parsed.ok ? null : parsed.message.replace('git.diff', 'git.openDiff');
}

const PLACES = ['first', 'second', 'third'];
// What a bound counts, by what it is of. A number has no unit.
const UNITS: Readonly<Record<string, string>> = { string: ' characters', array: ' items' };

/* The name an author gave the argument: its key in the options, or its place where it stands alone. */
function argumentNamed(path: readonly PropertyKey[], placed: boolean): string {
    const keys = path.slice(placed ? 1 : 0).map(String);

    return keys.length > 0 ? keys.join('.') : `the ${PLACES[Number(path[0] ?? 0)] ?? 'last'} argument`;
}

/* An option the call does not have, in the shape the argument came closest to where it may have several. */
function unknownOptionIn(issues: readonly z.core.$ZodIssue[]): { path: PropertyKey[]; key: string } | null {
    for (const issue of issues) {
        if (issue.code === 'unrecognized_keys') {
            return { path: issue.path, key: issue.keys[0]! };
        }

        const closest = issue.code === 'invalid_union' ? issue.errors.find((errors) => errors.every(({ code }) => code === 'unrecognized_keys')) : undefined;
        const found = closest === undefined ? null : unknownOptionIn(closest);

        if (found !== null) {
            return { path: [...issue.path, ...found.path], key: found.key };
        }
    }

    return null;
}

/* `placed` says that the first step of a path is the place of the argument in the call, and not a key. */
function wrongArgument(call: string, schema: z.core.$ZodType, issues: readonly z.core.$ZodIssue[], placed: boolean): string {
    const unknown = unknownOptionIn(issues);

    return unknown === null
        ? wrongValue(call, issues[0], placed)
        : unknownOptionMessage(call, unknown.path.slice(placed ? 1 : 0).map(String), unknown.key, optionsAt(schema, unknown.path));
}

function wrongValue(call: string, issue: z.core.$ZodIssue | undefined, placed: boolean): string {
    if (issue === undefined) {
        return `${call} takes another argument`;
    }

    // The words of an argument that may be one of several shapes are of the shape that came closest.
    if (issue.code === 'invalid_union') {
        const closest = issue.errors.flat().find((each) => each.code === 'too_big' || each.code === 'too_small');

        if (closest !== undefined) {
            return wrongValue(call, { ...closest, path: [...issue.path, ...closest.path] }, placed);
        }
    }

    const argument = argumentNamed(issue.path, placed);

    if (issue.code === 'too_big') {
        return `${call}: ${argument} is at most ${issue.maximum}${UNITS[issue.origin] ?? ''}`;
    }

    if (issue.code === 'too_small') {
        const unit = UNITS[issue.origin];

        if (unit !== undefined && issue.minimum === 1) {
            return `${call}: ${argument} is empty`;
        }

        return `${call}: ${argument} is ${issue.inclusive === false ? 'more than' : 'at least'} ${issue.minimum}${unit ?? ''}`;
    }

    return `${call} takes another argument: ${argument}: ${issue.message}`;
}

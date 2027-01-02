import { folderOf, type ProjectCallHandlers } from './call.ts';

export const gitCalls: ProjectCallHandlers<'git'> = {
    'git.status': (context, options) => context.machine.git().status(folderOf(context), options?.repository ?? '.'),
    'git.repositories': (context) => context.machine.git().repositories(folderOf(context)),
    'git.diff': (context, path, options) => context.machine.git().diff(folderOf(context), options?.repository ?? '.', path, options?.staged === true),
    'git.log': (context, options = {}) => context.machine.git().log(folderOf(context), options.repository ?? '.', options),
    'git.refs': (context, options) => context.machine.git().refs(folderOf(context), options?.repository ?? '.'),
    'git.tags': (context, options) => context.machine.git().tags(folderOf(context), options?.repository ?? '.'),
    'git.blob': (context, path, options) => context.machine.git().blob(folderOf(context), options?.repository ?? '.', path, options?.at ?? 'HEAD'),
    'git.compare': (context, from, to, options = {}) => context.machine.git().compare(folderOf(context), options.repository ?? '.', from, to, options),
    'git.stage': (context, paths, options) => context.machine.git().stage(folderOf(context), options?.repository ?? '.', paths),
    'git.unstage': (context, paths, options) => context.machine.git().unstage(folderOf(context), options?.repository ?? '.', paths),
    'git.commit': (context, message, options) =>
        context.machine.git().commit(folderOf(context), options?.repository ?? '.', message, options?.paths, context.signal),
    'git.createBranch': async (context, name, options) => ({
        commit: await context.machine.git().createBranch(folderOf(context), options?.repository ?? '.', name, options?.from)
    }),
    'git.fetch': (context, options) => context.machine.git().fetch(folderOf(context), options?.repository ?? '.', context.signal)
};

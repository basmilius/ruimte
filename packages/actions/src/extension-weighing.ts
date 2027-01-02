import type { ActionName } from './catalog.ts';

/*
 * What an extension gets of each action a person, Voice or an agent can run. An action the catalog gains needs an entry here
 * before `check` passes, so it is weighed on the day it arrives. How to weigh one is in `docs/EXTENSIONS.md`.
 */
export type ExtensionWeighing =
    /* The API has it, as this call or hook behind this permission; null for one that needs none. */
    | { state: 'open'; call: string; permission: string | null }
    /* Another call of the API gives an extension the same. */
    | { state: 'covered'; call: string }
    /* A person, Voice or an agent runs it, and an extension does not. */
    | { state: 'closed'; why: string };

function open(call: string, permission: string | null): ExtensionWeighing {
    return { state: 'open', call, permission };
}

function covered(call: string): ExtensionWeighing {
    return { state: 'covered', call };
}

function closed(why: string): ExtensionWeighing {
    return { state: 'closed', why };
}

const OWN_WINDOW = closed('Arranges the window of the person, who alone decides what stands where in it.');
const OWN_VIEWS = closed('Changes where the person keeps a view or a running session.');
const UNDO = closed('Would take back what the person or an agent did last, not what the extension did.');
const AS_CALLER = closed('Acts as the chat or node that calls it, and an extension is neither.');
const FOR_VOICE = closed('Helps Voice understand what a person said; an extension already has the ids.');
const ANSWERS_AGENT = closed('The person an agent asks answers it.');
const RUNNING_CHAT = closed('Changes how a chat of the person goes on, which the person decides in that chat.');
const OWN_TERMINAL = closed('An extension types into and ends only the terminals it opened, and this reaches any other.');
const PLAN = closed('A plan belongs to its chat, so only that chat and the person change it.');
const PROJECTS = closed('Which projects there are and which one is in front is the choice of the person.');
const BRANCH = closed('Changes the branch or the files that others and running agents stand on.');
const HALFWAY = closed('A merge that waits halfway is resolved by the person or the agent that started it.');
const EXPORT = closed('`host.render` and `host.copy` give an extension the picture and the clipboard.');
const COMPUTER = closed('Operating another app asks the person for each app, and only for an agent they gave the work to.');
const MACHINE = closed('Account, identity and who reaches the machine are never open to an extension.');
const PROCESSES = closed('What happens to a process is for the person to decide.');
const TOOLS = closed('Would have another extension work under permissions this one did not ask for.');
const LANGUAGE_REST = closed('Beyond the reads of `language`, which are what an editor shows of a file.');

export const EXTENSION_WEIGHING: Readonly<Record<ActionName, ExtensionWeighing>> = {
    'workspace.inspect': covered('useActiveView'),
    'target.resolve': FOR_VOICE,

    'view.focus': open('views.open', null),
    'view.rename': open('views.rename', 'views.write'),
    'view.create': open('views.create', 'views.write'),
    'view.delete': open('views.remove', 'views.write'),
    'view.duplicate': open('views.duplicate', 'views.write'),
    'view.placeOnCanvas': OWN_VIEWS,
    'view.showOnCanvas': OWN_VIEWS,
    'view.share': closed('Sharing puts work of one person in front of a team, which only that person does.'),
    'view.list': open('views.list', 'context.read'),
    'view.setIcon': open('views.setIcon', 'views.write'),
    'view.setImage': closed('A logo is the pick of the person; an icon is all an extension gives a view.'),
    'view.move': closed('The order of the sidebar is the one the person put it in.'),
    'flag.set': closed('A flag is a personal mark of the person and never part of the project.'),

    'node.focus': covered('canvas.reveal'),
    'node.rename': open('canvas.update', 'canvas.write'),
    'node.renameMany': covered('canvas.update'),
    'node.setColor': covered('canvas.update'),
    'node.create': open('canvas.createNote', 'canvas.write'),
    'node.createMany': covered('canvas.createNote'),
    'node.duplicate': open('canvas.duplicate', 'canvas.write'),
    'canvas.select': open('canvas.select', null),
    'node.delete': open('canvas.remove', 'canvas.write'),
    'group.create': open('canvas.group', 'canvas.write'),
    'group.arrange': covered('canvas.arrange'),
    'canvas.fit': closed('Moves the camera of the person further than bringing one node into view.'),
    'history.undo': UNDO,
    'history.redo': UNDO,
    'canvasText.create': open('canvas.createText', 'canvas.write'),
    'node.promoteToView': OWN_VIEWS,
    'node.moveToView': covered('canvas.moveToView'),
    'canvas.moveToView': open('canvas.moveToView', 'canvas.write'),
    'canvas.setLocks': closed('A lock is how the person keeps a canvas as it is.'),
    'node.list': open('canvas.nodes', 'context.read'),
    'node.arrange': open('canvas.arrange', 'canvas.write'),
    'node.layout': covered('canvas.update'),
    'link.list': covered('canvas.nodes'),
    'link.create': open('canvas.link', 'canvas.write'),
    'link.deleteMany': open('canvas.unlink', 'canvas.write'),

    'layout.save': OWN_WINDOW,
    'layout.apply': OWN_WINDOW,
    'layout.delete': OWN_WINDOW,
    'split.create': OWN_WINDOW,
    'split.close': OWN_WINDOW,
    'split.focus': OWN_WINDOW,
    'split.placeView': OWN_WINDOW,

    'terminal.clear': OWN_TERMINAL,
    'chat.send': open('chats.send', 'chats.send'),
    'chat.uiChoice': ANSWERS_AGENT,
    'chat.clear': closed('Throws a conversation away for good.'),
    'chat.read': open('chats.read', 'chats.read'),
    'terminal.read': open('terminals.read', 'terminals.read'),

    'agent.alert': AS_CALLER,
    'agent.notify': AS_CALLER,
    'visual.write': AS_CALLER,
    'visual.show': AS_CALLER,
    'visual.preview': AS_CALLER,
    'visual.list': AS_CALLER,
    'visual.remove': AS_CALLER,
    'chat.attach': AS_CALLER,
    'context.list': AS_CALLER,
    'context.find': covered('chats.search'),
    'context.read': open('context.read', 'context.read'),

    'terminal.preparePreview': OWN_TERMINAL,
    'terminal.prepare': OWN_TERMINAL,
    'chat.search': open('chats.search', 'chats.read'),
    'chat.external': closed('Lists sessions a person ran outside Ruimte, which are no part of the project.'),
    'project.search': closed(
        'Finds words in the Output, the plans and the work of agents in one call, each of which has a permission of its own; `chats.search` and `files.search` are open.'
    ),
    'chat.inspect': open('chats.inspect', 'chats.read'),
    'chat.stopTurn': open('chats.stop', 'chats.control'),
    'chat.unqueue': open('chats.unqueue', 'chats.control'),
    'chat.editQueued': RUNNING_CHAT,
    'chat.moveQueued': RUNNING_CHAT,
    'chat.stopQueue': RUNNING_CHAT,
    'chat.sendNow': closed('Cuts into a turn that is running, which only the person does.'),
    'chat.compact': open('chats.compact', 'chats.control'),
    'chat.restart': RUNNING_CHAT,
    'chat.configure': open('chats.configure', 'chats.control'),
    'chat.setProvider': RUNNING_CHAT,
    'chat.fork': open('chats.fork', 'chats.control'),
    'chat.continueOn': closed('Goes on under another account of the person, who picks which one pays.'),
    'chat.summarize': open('chats.summarize', 'chats.control'),
    'chat.turnDiff': open('chats.turnDiff', 'chats.read'),
    'chat.readSubagent': closed('What a sub-agent writes on the way is between it and its chat; `useSubagents` tells which ones there are.'),
    'chat.stopSubagent': RUNNING_CHAT,
    'chat.stopTask': RUNNING_CHAT,
    'chat.goal': RUNNING_CHAT,
    'chat.answer': ANSWERS_AGENT,
    'chat.dismissQuestion': ANSWERS_AGENT,
    'chat.approve': ANSWERS_AGENT,
    'terminal.stop': open('terminals.stop', 'terminals.control'),
    'terminal.resumeAgent': OWN_TERMINAL,
    'terminal.restart': OWN_TERMINAL,

    'plan.list': open('plans.list', 'chats.read'),
    'plan.read': open('plans.read', 'chats.read'),
    'plan.create': PLAN,
    'plan.setStepState': PLAN,
    'plan.addNote': PLAN,
    'plan.unlock': PLAN,
    'plan.addItem': PLAN,
    'plan.editItem': PLAN,
    'plan.moveItem': PLAN,
    'plan.removeItem': PLAN,
    'plan.setStatus': PLAN,
    'plan.delete': PLAN,

    'agents.inspect': covered('useAgents'),
    'agent.activity': covered('chats.read'),
    'extension.voiceList': TOOLS,
    'extension.voiceRun': TOOLS,
    'tool.list': TOOLS,
    'tool.run': TOOLS,
    'agent.answer': ANSWERS_AGENT,
    'task.list': AS_CALLER,
    'task.create': AS_CALLER,
    'task.complete': AS_CALLER,
    'agent.start': open('agents.start', 'agents.start'),
    'team.start': covered('agents.start'),
    'operation.get': AS_CALLER,

    'project.list': open('projects.list', 'projects.read'),
    'project.switch': PROJECTS,
    'project.close': PROJECTS,
    'project.create': PROJECTS,
    'chat.move': RUNNING_CHAT,
    'project.propose': AS_CALLER,
    'project.ignoredFiles': closed('Points at the files that hold secrets, such as `.env`, for a clone the person makes.'),
    'project.delete': PROJECTS,
    'project.setAppearance': closed('The name, icon and color of a project are what the person and the team know it by.'),
    'operation.cancel': AS_CALLER,

    'git.status': open('git.status', 'git.read'),
    'git.diff': open('git.diff', 'git.read'),
    'git.compare': open('git.compare', 'git.read'),
    'git.compareCommits': covered('git.compare'),
    'git.blob': open('git.blob', 'git.read'),
    'git.log': open('git.log', 'git.read'),
    'git.refs': open('git.refs', 'git.read'),
    'git.conflicts': HALFWAY,
    'git.conflict': HALFWAY,
    'git.stage': open('git.stage', 'git.write'),
    'git.unstage': open('git.unstage', 'git.write'),
    'git.discard': closed('Throws away work that git does not have yet.'),
    'git.suggestCommitMessage': covered('agents.run'),
    'git.commit': open('git.commit', 'git.write'),
    'git.fetch': open('git.fetch', 'git.write'),
    'git.pull': BRANCH,
    'git.push': closed('Sends work to others, who cannot be asked to forget it.'),
    'git.sync': BRANCH,
    'git.publishBranch': closed('Sends work to others, who cannot be asked to forget it.'),
    'git.checkout': BRANCH,
    'git.createBranch': open('git.createBranch', 'git.write'),
    'git.renameBranch': BRANCH,
    'git.deleteBranch': BRANCH,
    'git.merge': BRANCH,
    'git.rebase': BRANCH,
    'git.stash': BRANCH,
    'git.popStash': BRANCH,
    'git.proposeResolution': HALFWAY,
    'git.resolveConflict': HALFWAY,
    'git.operation': HALFWAY,

    'worktree.list': open('worktrees.list', 'worktrees.read'),
    'worktree.diff': open('worktrees.diff', 'worktrees.read'),
    'worktree.create': open('worktrees.create', 'worktrees.write'),
    'worktree.merge': BRANCH,
    'worktree.remove': closed('A worktree may hold work an agent did not commit, so only the person removes one.'),

    'launch.save': closed('Saving a launch approves its command, which only the person does.'),
    'launch.list': open('launches.list', 'launches.read'),
    'launch.read': open('launches.read', 'launches.read'),
    'launch.create': open('launches.create', 'launches.write'),
    'launch.edit': open('launches.edit', 'launches.write'),
    'launch.start': open('launches.start', 'launches.run'),
    'launch.restart': open('launches.restart', 'launches.run'),
    'launch.stop': open('launches.stop', 'launches.run'),
    'routine.list': open('routines.list', 'routines.read'),
    'routine.create': open('routines.create', 'routines.write'),
    'routine.edit': open('routines.edit', 'routines.write'),
    'routine.pause': open('routines.pause', 'routines.run'),
    'routine.resume': open('routines.resume', 'routines.run'),
    'routine.run': open('routines.run', 'routines.run'),
    'secret.request': closed('A secret a person types goes to what asked for it, and never to an extension.'),

    'database.request': closed('Carries what a person changes in a database view, writes included.'),
    'database.list': open('database.connections', 'database.read'),
    'database.tables': open('database.tables', 'database.read'),
    'database.describe': open('database.describe', 'database.read'),
    'database.query': open('database.query', 'database.read'),
    'database.execute': closed('Writes data nothing brings back.'),

    'language.diagnostics': open('language.diagnostics', 'language.read'),
    'language.hover': open('language.hover', 'language.read'),
    'language.definition': open('language.definition', 'language.read'),
    'language.references': open('language.references', 'language.read'),
    'language.symbols': open('language.symbols', 'language.read'),
    'language.problems': open('language.problems', 'language.read'),
    'language.supertypes': LANGUAGE_REST,
    'language.subtypes': LANGUAGE_REST,
    'language.sql': LANGUAGE_REST,
    'template.list': closed('Holds the templates a person wrote for their own editor.'),
    'template.add': covered('defineTemplate'),

    'artifact.publish': open('artifacts.publish', 'artifacts.write'),
    'artifact.list': open('artifacts.list', 'artifacts.read'),
    'artifact.read': open('artifacts.read', 'artifacts.read'),

    'file.list': open('files.list', 'files.read'),
    'file.search': open('files.find', 'files.read'),
    'file.grep': open('files.search', 'files.read'),
    'file.read': open('files.readText', 'files.read'),
    'file.preview': open('files.open', null),
    'file.reveal': covered('files.open'),
    'file.create': open('files.createFolder', 'files.write'),
    'file.delete': open('files.remove', 'files.write'),
    'file.rename': open('files.rename', 'files.write'),
    'file.copyPath': covered('host.copy'),
    'file.copy': closed('Puts files of the person on the clipboard for another app to paste.'),

    'node.update': open('canvas.writeNote', 'canvas.write'),
    'node.updateMany': covered('canvas.writeNote'),
    'note.read': covered('context.read'),
    'drawing.read': open('drawings.read', 'context.read'),
    'drawing.addElements': covered('drawings.edit'),
    'drawing.updateElements': covered('drawings.edit'),
    'drawing.deleteElements': covered('drawings.edit'),
    'drawing.duplicateElements': covered('drawings.edit'),
    'drawing.reorderElements': closed('What an edit adds goes on top, and the order of what the person drew stays theirs.'),
    'drawing.lockElements': closed('A lock is how the person keeps an element as it is.'),
    'drawing.replaceContent': covered('drawings.edit'),
    'drawing.copy': EXPORT,
    'drawing.export': EXPORT,
    'drawing.edit': open('drawings.edit', 'canvas.write'),
    'diagram.read': open('diagrams.read', 'context.read'),
    'diagram.updateNode': covered('diagrams.write'),
    'diagram.resetPosition': covered('diagrams.write'),
    'diagram.replaceContent': open('diagrams.write', 'canvas.write'),
    'diagram.copy': EXPORT,
    'diagram.export': EXPORT,

    'browser.inspect': open('browser.inspect', 'browser.read'),
    'browser.navigate': open('browser.navigate', 'browser.control'),
    'browser.back': open('browser.back', 'browser.control'),
    'browser.forward': open('browser.forward', 'browser.control'),
    'browser.reload': open('browser.reload', 'browser.control'),
    'browser.stop': open('browser.stop', 'browser.control'),
    'browser.screenshot': open('browser.screenshot', 'browser.read'),
    'browser.run': closed('Runs headless pages that belong to the session of one agent, and an extension has no session.'),
    'browserRun.control': closed('Pauses or ends the pages an agent works in, which only the person does.'),

    'computer.answerApproval': COMPUTER,
    'computer.apps': COMPUTER,
    'computer.state': COMPUTER,
    'computer.sequence': COMPUTER,
    'computer.read': COMPUTER,
    'computer.wait': COMPUTER,
    'computer.click': COMPUTER,
    'computer.type': COMPUTER,
    'computer.key': COMPUTER,
    'computer.setValue': COMPUTER,
    'computer.scroll': COMPUTER,
    'computer.menu': COMPUTER,
    'computer.drag': COMPUTER,
    'computer.open': COMPUTER,
    'computer.control': COMPUTER,

    'device.inspect': open('devices.inspect', 'devices.read'),
    'device.list': open('devices.list', 'devices.read'),
    'device.screenshot': open('devices.screenshot', 'devices.read'),
    'device.tap': open('devices.tap', 'devices.control'),
    'device.swipe': open('devices.swipe', 'devices.control'),
    'device.button': open('devices.button', 'devices.control'),
    'device.type': open('devices.type', 'devices.control'),
    'device.launch': open('devices.launch', 'devices.control'),
    'device.set': open('devices.set', 'devices.control'),
    'device.open': open('devices.open', 'devices.control'),
    'device.permission': open('devices.permission', 'devices.control'),
    'device.push': open('devices.push', 'devices.control'),
    'device.biometric': open('devices.biometric', 'devices.control'),
    // Only the write: a device's clipboard holds what a person copied, so no call reads it.
    'device.clipboard': open('devices.setClipboard', 'devices.control'),
    'device.record': open('devices.record', 'devices.read'),
    'device.install': open('devices.install', 'devices.control'),
    'device.media': open('devices.media', 'devices.control'),
    'device.terminate': open('devices.terminate', 'devices.control'),
    'device.start': open('devices.start', 'devices.control'),
    'device.control': closed('Takes a device over from the agent that operates it, which only the person does.'),

    'process.list': open('processes.list', 'processes.read'),
    'process.alerts': open('processes.alerts', 'processes.read'),
    'process.dismissAlert': PROCESSES,
    'process.signal': PROCESSES,

    'machine.setIdentity': MACHINE,
    'machine.setNodeSize': MACHINE,
    'machine.setStartFolder': MACHINE,
    'machine.revokeAccess': MACHINE,

    'provider.catalog': closed('Lists agents the person may still install, in Settings; `providers.list` names the ones that are here.'),
    'provider.versions': closed('Which version of a CLI runs here and when it is updated is for the person, in Settings.'),
    'provider.limits': covered('usage.limits'),
    'usage.summary': open('usage.summary', 'usage.read'),
    'usage.limits': open('usage.limits', 'usage.read')
};

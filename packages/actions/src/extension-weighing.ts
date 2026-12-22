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
    | { state: 'closed'; why: string }
    /* Opens in API 1.0 as this call, which is not built yet. Several actions may wait for one call. */
    | { state: 'planned'; call: string; permission: string };

function open(call: string, permission: string | null): ExtensionWeighing {
    return { state: 'open', call, permission };
}

function covered(call: string): ExtensionWeighing {
    return { state: 'covered', call };
}

function closed(why: string): ExtensionWeighing {
    return { state: 'closed', why };
}

function planned(call: string, permission: string): ExtensionWeighing {
    return { state: 'planned', call, permission };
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
const LANGUAGE_REST = closed('Beyond the five reads of `language`, which are what an editor shows of a file.');

export const EXTENSION_WEIGHING: Readonly<Record<ActionName, ExtensionWeighing>> = {
    'workspace.inspect': covered('useActiveView'),
    'target.resolve': FOR_VOICE,

    'view.focus': open('views.open', null),
    'view.rename': open('views.rename', 'views.write'),
    'view.create': open('views.createCanvas', 'views.write'),
    'view.delete': planned('views.remove', 'views.write'),
    'view.duplicate': planned('views.duplicate', 'views.write'),
    'view.placeOnCanvas': OWN_VIEWS,
    'view.showOnCanvas': OWN_VIEWS,
    'view.share': closed('Sharing puts work of one person in front of a team, which only that person does.'),
    'view.list': planned('views.list', 'context.read'),
    'view.setIcon': planned('views.setIcon', 'views.write'),
    'view.setImage': closed('A logo is the pick of the person; an icon is all an extension gives a view.'),
    'view.move': closed('The order of the sidebar is the one the person put it in.'),
    'flag.set': closed('A flag is a personal mark of the person and never part of the project.'),

    'node.focus': covered('canvas.reveal'),
    'node.rename': open('canvas.update', 'canvas.write'),
    'node.renameMany': covered('canvas.update'),
    'node.setColor': planned('canvas.setColor', 'canvas.write'),
    'node.create': open('canvas.createNote', 'canvas.write'),
    'node.createMany': covered('canvas.createNote'),
    'node.duplicate': planned('canvas.duplicate', 'canvas.write'),
    'canvas.select': open('canvas.select', null),
    'node.delete': open('canvas.remove', 'canvas.write'),
    'group.create': open('canvas.group', 'canvas.write'),
    'group.arrange': covered('canvas.arrange'),
    'canvas.fit': closed('Moves the camera of the person further than bringing one node into view.'),
    'history.undo': UNDO,
    'history.redo': UNDO,
    'canvasText.create': planned('canvas.createText', 'canvas.write'),
    'node.promoteToView': OWN_VIEWS,
    'node.moveToView': planned('canvas.moveToView', 'canvas.write'),
    'canvas.moveToView': planned('canvas.moveToView', 'canvas.write'),
    'canvas.setLocks': closed('A lock is how the person keeps a canvas as it is.'),
    'node.list': open('canvas.nodes', 'context.read'),
    'node.arrange': open('canvas.arrange', 'canvas.write'),
    'node.layout': covered('canvas.update'),
    'link.list': covered('canvas.nodes'),
    'link.create': open('canvas.link', 'canvas.write'),
    'link.delete': open('canvas.unlink', 'canvas.write'),
    'link.deleteMany': covered('canvas.unlink'),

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
    'context.read': open('context.read', 'context.read'),

    'terminal.preparePreview': OWN_TERMINAL,
    'terminal.prepare': OWN_TERMINAL,
    'chat.search': planned('chats.search', 'chats.read'),
    'chat.external': closed('Lists sessions a person ran outside Ruimte, which are no part of the project.'),
    'chat.inspect': open('chats.inspect', 'chats.read'),
    'chat.stopTurn': planned('chats.stop', 'chats.control'),
    'chat.unqueue': planned('chats.unqueue', 'chats.control'),
    'chat.editQueued': RUNNING_CHAT,
    'chat.sendNow': closed('Cuts into a turn that is running, which only the person does.'),
    'chat.compact': planned('chats.compact', 'chats.control'),
    'chat.restart': RUNNING_CHAT,
    'chat.configure': planned('chats.configure', 'chats.control'),
    'chat.setProvider': RUNNING_CHAT,
    'chat.fork': planned('chats.fork', 'chats.control'),
    'chat.continueOn': closed('Goes on under another account of the person, who picks which one pays.'),
    'chat.summarize': planned('chats.summarize', 'chats.control'),
    'chat.turnDiff': planned('chats.turnDiff', 'chats.read'),
    'chat.readSubagent': closed('What a sub-agent writes on the way is between it and its chat; `useSubagents` tells which ones there are.'),
    'chat.stopSubagent': RUNNING_CHAT,
    'chat.stopTask': RUNNING_CHAT,
    'chat.goal': RUNNING_CHAT,
    'chat.answer': ANSWERS_AGENT,
    'chat.dismissQuestion': ANSWERS_AGENT,
    'chat.approve': ANSWERS_AGENT,
    'terminal.stop': planned('terminals.stop', 'terminals.control'),
    'terminal.resumeAgent': OWN_TERMINAL,
    'terminal.restart': OWN_TERMINAL,

    'plan.list': planned('plans.list', 'chats.read'),
    'plan.read': planned('plans.read', 'chats.read'),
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
    'git.compare': planned('git.compare', 'git.read'),
    'git.compareCommits': planned('git.compare', 'git.read'),
    'git.blob': planned('git.blob', 'git.read'),
    'git.log': open('git.log', 'git.read'),
    'git.refs': planned('git.refs', 'git.read'),
    'git.conflicts': HALFWAY,
    'git.conflict': HALFWAY,
    'git.stage': planned('git.stage', 'git.write'),
    'git.unstage': planned('git.unstage', 'git.write'),
    'git.discard': closed('Throws away work that git does not have yet.'),
    'git.suggestCommitMessage': covered('agents.run'),
    'git.commit': planned('git.commit', 'git.write'),
    'git.fetch': planned('git.fetch', 'git.write'),
    'git.pull': BRANCH,
    'git.push': closed('Sends work to others, who cannot be asked to forget it.'),
    'git.sync': BRANCH,
    'git.publishBranch': closed('Sends work to others, who cannot be asked to forget it.'),
    'git.checkout': BRANCH,
    'git.createBranch': planned('git.createBranch', 'git.write'),
    'git.renameBranch': BRANCH,
    'git.deleteBranch': BRANCH,
    'git.merge': BRANCH,
    'git.rebase': BRANCH,
    'git.stash': BRANCH,
    'git.popStash': BRANCH,
    'git.proposeResolution': HALFWAY,
    'git.resolveConflict': HALFWAY,
    'git.operation': HALFWAY,

    'worktree.list': planned('worktrees.list', 'worktrees.read'),
    'worktree.diff': planned('worktrees.diff', 'worktrees.read'),
    'worktree.create': planned('worktrees.create', 'worktrees.write'),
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
    'routine.create': planned('routines.create', 'routines.write'),
    'routine.edit': planned('routines.edit', 'routines.write'),
    'routine.pause': open('routines.pause', 'routines.run'),
    'routine.resume': open('routines.resume', 'routines.run'),
    'routine.run': open('routines.run', 'routines.run'),
    'secret.request': closed('A secret a person types goes to what asked for it, and never to an extension.'),

    'database.request': closed('Carries what a person changes in a database view, writes included.'),
    'database.list': open('database.connections', 'database.read'),
    'database.tables': planned('database.tables', 'database.read'),
    'database.describe': planned('database.describe', 'database.read'),
    'database.query': open('database.query', 'database.read'),
    'database.execute': closed('Writes data nothing brings back.'),

    'language.diagnostics': planned('language.problems', 'language.read'),
    'language.hover': planned('language.hover', 'language.read'),
    'language.definition': planned('language.definition', 'language.read'),
    'language.references': planned('language.references', 'language.read'),
    'language.symbols': planned('language.symbols', 'language.read'),
    'language.problems': planned('language.problems', 'language.read'),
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
    'file.grep': planned('files.search', 'files.read'),
    'file.read': open('files.readText', 'files.read'),
    'file.preview': open('files.open', null),
    'file.reveal': covered('files.open'),
    'file.create': planned('files.createFolder', 'files.write'),
    'file.delete': planned('files.remove', 'files.write'),
    'file.rename': planned('files.rename', 'files.write'),
    'file.copyPath': covered('host.copy'),
    'file.copy': closed('Puts files of the person on the clipboard for another app to paste.'),

    'node.update': open('canvas.writeNote', 'canvas.write'),
    'node.updateMany': covered('canvas.writeNote'),
    'note.read': covered('context.read'),
    'drawing.read': planned('drawings.read', 'context.read'),
    'drawing.addElements': planned('drawings.write', 'canvas.write'),
    'drawing.updateElements': planned('drawings.write', 'canvas.write'),
    'drawing.deleteElements': planned('drawings.write', 'canvas.write'),
    'drawing.duplicateElements': planned('drawings.write', 'canvas.write'),
    'drawing.reorderElements': planned('drawings.write', 'canvas.write'),
    'drawing.lockElements': closed('A lock is how the person keeps an element as it is.'),
    'drawing.replaceContent': planned('drawings.write', 'canvas.write'),
    'drawing.copy': EXPORT,
    'drawing.export': EXPORT,
    'drawing.edit': planned('drawings.write', 'canvas.write'),
    'diagram.read': planned('diagrams.read', 'context.read'),
    'diagram.updateNode': planned('diagrams.write', 'canvas.write'),
    'diagram.resetPosition': planned('diagrams.write', 'canvas.write'),
    'diagram.replaceContent': planned('diagrams.write', 'canvas.write'),
    'diagram.copy': EXPORT,
    'diagram.export': EXPORT,

    'browser.inspect': open('browser.inspect', 'browser.read'),
    'browser.navigate': open('browser.navigate', 'browser.control'),
    'browser.back': open('browser.back', 'browser.control'),
    'browser.forward': open('browser.forward', 'browser.control'),
    'browser.reload': open('browser.reload', 'browser.control'),
    'browser.stop': planned('browser.stop', 'browser.control'),
    'browser.screenshot': open('browser.screenshot', 'browser.read'),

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
    'device.swipe': planned('devices.swipe', 'devices.control'),
    'device.button': planned('devices.button', 'devices.control'),
    'device.type': planned('devices.type', 'devices.control'),
    'device.launch': open('devices.launch', 'devices.control'),
    'device.set': planned('devices.set', 'devices.control'),
    'device.open': planned('devices.open', 'devices.control'),
    'device.permission': planned('devices.permission', 'devices.control'),
    'device.push': planned('devices.push', 'devices.control'),
    'device.biometric': planned('devices.biometric', 'devices.control'),
    'device.clipboard': planned('devices.clipboard', 'devices.control'),
    'device.record': planned('devices.record', 'devices.read'),
    'device.install': planned('devices.install', 'devices.control'),
    'device.media': planned('devices.media', 'devices.control'),
    'device.terminate': planned('devices.terminate', 'devices.control'),
    'device.start': planned('devices.start', 'devices.control'),
    'device.control': closed('Takes a device over from the agent that operates it, which only the person does.'),

    'process.list': planned('processes.list', 'processes.read'),
    'process.alerts': planned('processes.alerts', 'processes.read'),
    'process.dismissAlert': PROCESSES,
    'process.signal': PROCESSES,

    'machine.setIdentity': MACHINE,
    'machine.setNodeSize': MACHINE,
    'machine.setStartFolder': MACHINE,
    'machine.revokeAccess': MACHINE,

    'provider.catalog': planned('providers.list', 'usage.read'),
    'provider.versions': closed('Which version of a CLI runs here and when it is updated is for the person, in Settings.'),
    'provider.limits': covered('useUsageLimits'),
    'usage.summary': planned('usage.summary', 'usage.read'),
    'usage.limits': open('useUsageLimits', 'usage.read')
};

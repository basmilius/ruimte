import { CodedError } from '@adecore/agents';

type ProjectErrorCode =
    | 'project-not-found'
    | 'project-missing'
    | 'project-invalid'
    // The file is ahead of this daemon. Nothing is written, nothing is moved: only a newer Ruimte may touch it.
    | 'project-too-new'
    | 'rev-conflict'
    | 'folder-not-found'
    | 'folder-create-failed'
    | 'bad-icon'
    // A divider, a kind this version cannot read, or no view of the project at all: nothing there wears a mark or an image.
    | 'view-without-mark'
    // An undo of a view's image found the view wearing something another client chose since, and left it.
    | 'view-image-changed'
    // Another copy of the canvas is open here, and a session is keyed on its node id.
    | 'project-ids-taken'
    // A node that runs on another machine would reach the shared file as a plain node of this one.
    | 'remote-node-shared'
    // A node that runs on another machine would start here as soon as it became a view of its own.
    | 'remote-node-view'
    // A machine named for a node that cannot run there: wrong kind, this very machine, or work already started here.
    | 'remote-node-invalid'
    // The canvas a machine keeps for another one is not a view to commit.
    | 'hidden-view-shared'
    // A design would move onto the folder of another, such as one a teammate shared under the same name.
    | 'design-folder-taken'
    // The design agent to keep is gone, is no design agent, or belongs to another project.
    | 'no-design-agent';

export class ProjectError extends CodedError<ProjectErrorCode> {}

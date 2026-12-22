import { MAX_PER_CALL, MAX_TITLE_LENGTH } from '../index.ts';
import { without, type WriteCases } from './case.ts';

const note = {
    viewId: 'board',
    kind: 'note',
    title: null,
    content: 'Ideas',
    url: null,
    command: null,
    path: null,
    provider: null,
    at: { x: 120, y: -40 }
} as const;

const manyNote = {
    kind: 'note',
    title: null,
    content: 'Ideas',
    url: null,
    path: null,
    source: null,
    cwd: null,
    beside: null,
    device: null,
    color: null
} as const;

export const cases: WriteCases = {
    'node.focus': {
        actors: ['person', 'voice', 'automation'],
        input: { viewId: 'board', nodeId: 'chat-1' },
        refused: { 'an empty node': { viewId: 'board', nodeId: '' }, 'no canvas': { nodeId: 'chat-1' } }
    },
    'node.rename': {
        actors: ['person', 'voice', 'agent', 'automation', 'extension'],
        input: { viewId: 'board', nodeId: 'chat-1', name: 'Reviewer' },
        refused: {
            'a blank name': { viewId: 'board', nodeId: 'chat-1', name: ' ' },
            'a name past the title limit': { viewId: 'board', nodeId: 'chat-1', name: 'x'.repeat(MAX_TITLE_LENGTH + 1) }
        }
    },
    'node.renameMany': {
        actors: ['agent'],
        input: {
            viewId: 'board',
            nodes: [
                { nodeId: 'chat-1', name: 'Reviewer' },
                { nodeId: 'note-1', name: 'Plan' }
            ]
        },
        refused: {
            'no nodes at all': { viewId: 'board', nodes: [] },
            'more nodes than one call renames': {
                viewId: 'board',
                nodes: Array.from({ length: MAX_PER_CALL + 1 }, () => ({ nodeId: 'note-1', name: 'Plan' }))
            },
            'a blank name': { viewId: 'board', nodes: [{ nodeId: 'note-1', name: ' ' }] },
            'a node without a name': { viewId: 'board', nodes: [{ nodeId: 'note-1' }] }
        }
    },
    'node.create': {
        actors: ['person', 'voice', 'agent', 'automation', 'extension'],
        input: note,
        refused: {
            'a kind no action makes': { ...note, kind: 'unknown' },
            'a point without y': { ...note, at: { x: 1 } },
            'a blank address': { ...note, url: '  ' },
            'no title at all': without(note, 'title')
        },
        restricted: {
            kind: { value: 'drawing', actors: ['agent'] },
            browserOwner: { value: 'endpoint-2', actors: ['person'] },
            account: { value: 'work', actors: ['person'] },
            source: { value: 'sketch', actors: ['agent'] },
            cwd: { value: 'apps/client', actors: ['person', 'agent'] },
            beside: { value: 'chat-1', actors: ['agent', 'extension'] },
            side: { value: 'left', actors: ['agent'] },
            x: { value: 120, actors: ['agent'] },
            y: { value: -40, actors: ['agent'] },
            w: { value: 480, actors: ['agent'] },
            h: { value: 320, actors: ['agent'] },
            device: { value: 'sim-1', actors: ['agent'] },
            resume: { value: 'session-1', actors: ['person'] },
            color: { value: 'teal', actors: ['agent', 'extension'] },
            artifact: { value: 'art-1', actors: ['person', 'agent'] },
            artifactVersion: { value: 'ver-1', actors: ['person', 'agent'] },
            routine: { value: 'morning-summary', actors: ['person', 'agent'] }
        }
    },
    'node.createMany': {
        actors: ['agent'],
        input: {
            viewId: 'board',
            nodes: [
                { ...manyNote, title: 'One' },
                { ...manyNote, title: 'Two', color: 'teal' }
            ]
        },
        refused: {
            'no nodes at all': { viewId: 'board', nodes: [] },
            'more nodes than one call adds': { viewId: 'board', nodes: Array.from({ length: MAX_PER_CALL + 1 }, () => manyNote) },
            'a kind no action makes': { viewId: 'board', nodes: [{ ...manyNote, kind: 'unknown' }] },
            'a color off the set': { viewId: 'board', nodes: [{ ...manyNote, color: '#ff0000' }] },
            'a side it has not': { viewId: 'board', nodes: [{ ...manyNote, side: 'under' }] },
            'a node without its fields': { viewId: 'board', nodes: [{ kind: 'note' }] }
        }
    },
    'node.setColor': {
        actors: ['person', 'voice', 'agent', 'extension'],
        input: { viewId: 'board', nodeId: 'note-1', color: 'teal' },
        refused: {
            'a paper only old notes have': { viewId: 'board', nodeId: 'note-1', color: 'gray' },
            'a color off the set': { viewId: 'board', nodeId: 'note-1', color: '#ff0000' },
            'no color at all': { viewId: 'board', nodeId: 'note-1' },
            'an empty node': { viewId: 'board', nodeId: '', color: null }
        }
    },
    'node.duplicate': {
        actors: ['person', 'voice', 'automation', 'extension'],
        input: { viewId: 'board', nodeId: 'note-1' },
        refused: { 'an empty node': { viewId: 'board', nodeId: '' } }
    },
    'canvas.select': {
        actors: ['person', 'voice', 'automation'],
        input: { viewId: 'board', nodeIds: ['note-1', 'text-1'] },
        refused: { 'nothing to select': { viewId: 'board', nodeIds: [] }, 'an empty id': { viewId: 'board', nodeIds: [''] } }
    },
    'node.delete': {
        actors: ['person', 'voice', 'agent', 'automation'],
        input: { viewId: 'board', nodeIds: ['note-1'] },
        refused: { 'nothing to delete': { viewId: 'board', nodeIds: [] }, 'one id instead of a list': { viewId: 'board', nodeIds: 'note-1' } },
        confirms: true
    },
    'group.create': {
        actors: ['person', 'voice', 'agent', 'automation', 'extension'],
        input: { viewId: 'board', nodeIds: ['note-1', 'chat-1'] },
        refused: { 'nothing to group': { viewId: 'board', nodeIds: [] } },
        restricted: {
            label: { value: 'Research', actors: ['agent'] },
            color: { value: 'teal', actors: ['agent'] }
        }
    },
    'group.arrange': {
        actors: ['person', 'voice'],
        input: { viewId: 'board', groupId: 'group-1' },
        refused: { 'an empty group': { viewId: 'board', groupId: '' } }
    },
    'canvas.fit': {
        actors: ['person', 'voice', 'automation'],
        input: { viewId: 'board' },
        refused: { 'an empty view': { viewId: '' } }
    },
    'history.undo': {
        actors: ['person', 'voice', 'automation'],
        input: { viewId: 'board' },
        refused: { 'no view': {} }
    },
    'history.redo': {
        actors: ['person', 'voice', 'automation'],
        input: { viewId: 'board' },
        refused: { 'no view': {} }
    },
    'canvasText.create': {
        actors: ['person', 'voice', 'extension'],
        input: { viewId: 'board', text: 'Phase two', at: null },
        refused: { 'blank text': { viewId: 'board', text: ' ', at: null }, 'no place at all': { viewId: 'board', text: 'Phase two' } }
    },
    'node.promoteToView': {
        actors: ['person', 'voice'],
        input: { viewId: 'board', nodeId: 'chat-1' },
        refused: { 'no node': { viewId: 'board' } },
        confirms: true
    },
    'node.moveToView': {
        actors: ['person', 'voice'],
        input: { viewId: 'board', nodeId: 'chat-1', targetViewId: 'archive' },
        refused: { 'no target': { viewId: 'board', nodeId: 'chat-1' }, 'an empty target': { viewId: 'board', nodeId: 'chat-1', targetViewId: '' } },
        confirms: true
    },
    'canvas.moveToView': {
        actors: ['person', 'agent', 'extension'],
        input: { viewId: 'board', ids: ['chat-1', 'note-1', 'text-1'], targetViewId: 'archive', newViewName: null },
        refused: {
            'nothing to move': { viewId: 'board', ids: [], targetViewId: 'archive', newViewName: null },
            'an empty id': { viewId: 'board', ids: ['chat-1', ''], targetViewId: 'archive', newViewName: null },
            'more items than one call moves': {
                viewId: 'board',
                ids: Array.from({ length: MAX_PER_CALL + 1 }, (_, i) => `note-${i}`),
                targetViewId: 'archive',
                newViewName: null
            },
            'both a canvas and a new one': { viewId: 'board', ids: ['chat-1'], targetViewId: 'archive', newViewName: 'Split off' },
            'neither a canvas nor a new one': { viewId: 'board', ids: ['chat-1'], targetViewId: null, newViewName: null },
            'no target fields at all': { viewId: 'board', ids: ['chat-1'] },
            'an empty target': { viewId: 'board', ids: ['chat-1'], targetViewId: '', newViewName: null },
            'a blank new name': { viewId: 'board', ids: ['chat-1'], targetViewId: null, newViewName: ' ' },
            'a new name past the title limit': { viewId: 'board', ids: ['chat-1'], targetViewId: null, newViewName: 'x'.repeat(MAX_TITLE_LENGTH + 1) }
        },
        restricted: { dropLines: { value: true, actors: ['agent', 'extension'] }, at: { value: { x: 40, y: 80 }, actors: ['person'] } },
        confirms: true
    },
    'canvas.setLocks': {
        actors: ['person', 'voice'],
        input: { viewId: 'board', locked: true, gestures: ['pan', 'zoom'] },
        refused: {
            'a gesture the canvas has not': { viewId: 'board', locked: true, gestures: ['rotate'] },
            'an empty list of gestures': { viewId: 'board', locked: true, gestures: [] }
        }
    },
    'node.arrange': {
        actors: ['person', 'agent', 'extension'],
        input: { viewId: 'board', nodeIds: ['chat-1', 'chat-2', 'chat-3'], layout: 'grid', columns: 2 },
        refused: {
            'a layout it has not': { viewId: 'board', nodeIds: ['chat-1'], layout: 'circle', columns: null },
            'no columns at all': { viewId: 'board', nodeIds: ['chat-1'], layout: 'grid', columns: 0 },
            'nothing to arrange': { viewId: 'board', nodeIds: [], layout: 'row', columns: null },
            'a gap below nothing': { viewId: 'board', nodeIds: ['chat-1'], layout: 'row', columns: null, gap: -1 },
            'a side it has not': { viewId: 'board', nodeIds: ['chat-1'], layout: 'row', columns: null, side: 'under' }
        }
    },
    'node.layout': {
        actors: ['person', 'agent', 'extension'],
        input: {
            viewId: 'board',
            nodes: [
                { nodeId: 'chat-1', x: 0, y: 0, w: 480, h: 320 },
                { nodeId: 'chat-2', side: 'below', beside: 'chat-1', gap: 80 }
            ]
        },
        refused: {
            'no nodes at all': { viewId: 'board', nodes: [] },
            'more nodes than one call places': { viewId: 'board', nodes: Array.from({ length: MAX_PER_CALL + 1 }, () => ({ nodeId: 'chat-1', w: 480 })) },
            'a row without a node': { viewId: 'board', nodes: [{ w: 480 }] },
            'a side it has not': { viewId: 'board', nodes: [{ nodeId: 'chat-1', side: 'under' }] }
        }
    },
    'link.create': {
        actors: ['person', 'agent', 'extension'],
        input: { viewId: 'board', from: null, to: ['chat-2'] },
        refused: { 'nowhere to run': { viewId: 'board', from: null, to: [] }, 'an empty start': { viewId: 'board', from: '', to: ['chat-2'] } },
        restricted: {
            label: { value: 'Reviews', actors: ['agent'] },
            role: { value: 'reviewer', actors: ['agent'] }
        }
    },
    'link.delete': {
        actors: ['person', 'agent', 'extension'],
        input: { viewId: 'board', edgeId: 'edge-1' },
        refused: { 'an empty line': { viewId: 'board', edgeId: '' } }
    },
    'link.deleteMany': {
        actors: ['person', 'agent'],
        input: { viewId: 'board', edgeIds: ['edge-1', 'edge-2'] },
        refused: {
            'no lines at all': { viewId: 'board', edgeIds: [] },
            'an empty line': { viewId: 'board', edgeIds: ['edge-1', ''] },
            'more lines than one call removes': { viewId: 'board', edgeIds: Array.from({ length: MAX_PER_CALL + 1 }, (_, i) => `edge-${i}`) }
        }
    }
};

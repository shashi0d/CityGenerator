/**
 * storyToFlow / flowToStory
 * Converts between Story JSON schema and React Flow nodes/edges.
 * Positions are stored in node._uiPosition (UI metadata, not story data).
 */

const NODE_TYPE_ORDER = [
    'SCENE_OPEN', 'CHARACTER_MOVE', 'VEHICLE_ENTER',
    'ZOOM_TO_UI', 'INTERACTIVE', 'BRANCH', 'WAIT', 'SCENE_END',
];

const NODE_W = 230;
const NODE_H = 90;
const COL_GAP = 80;
const ROW_GAP = 60;

/**
 * Auto-layout: topological sort → assign column per node, rows for branches.
 */
function autoLayout(storyNodes, storyEdges) {
    const positions = {};
    const visited = new Set();
    const edgeMap = {};

    storyEdges.forEach(e => {
        if (!edgeMap[e.from]) edgeMap[e.from] = [];
        edgeMap[e.from].push(e.to);
    });

    // BFS from first node
    const queue = [{ id: storyNodes[0]?.id, col: 0, row: 0 }];
    const colRows = {}; // col → next available row index

    while (queue.length) {
        const { id, col, row } = queue.shift();
        if (visited.has(id)) continue;
        visited.add(id);

        if (!colRows[col]) colRows[col] = 0;
        const actualRow = Math.max(row, colRows[col]);
        colRows[col] = actualRow + 1;

        positions[id] = {
            x: col * (NODE_W + COL_GAP) + 40,
            y: actualRow * (NODE_H + ROW_GAP) + 40,
        };

        const nexts = edgeMap[id] || [];
        nexts.forEach((nextId, i) => {
            queue.push({ id: nextId, col: col + 1, row: actualRow + i });
        });
    }

    // Any unvisited nodes (disconnected) go below
    let floatRow = Math.max(...Object.values(colRows), 0) + 1;
    storyNodes.forEach(n => {
        if (!positions[n.id]) {
            positions[n.id] = { x: 40, y: floatRow * (NODE_H + ROW_GAP) + 40 };
            floatRow++;
        }
    });

    return positions;
}

/**
 * Story JSON → React Flow nodes + edges
 */
export function storyToFlow(story) {
    if (!story?.nodes) return { nodes: [], edges: [] };

    const positions = autoLayout(story.nodes, story.edges || []);

    const rfNodes = story.nodes.map(node => ({
        id: node.id,
        type: 'storyNode',
        position: node._uiPosition || positions[node.id] || { x: 0, y: 0 },
        data: { node },
        selected: false,
    }));

    const rfEdges = (story.edges || []).map(edge => {
        // Find branch label if applicable
        const fromNode = story.nodes.find(n => n.id === edge.from);
        const branchLabel = edge.branch
            ? fromNode?.branches?.find(b => b.id === edge.branch)?.label
            : undefined;

        return {
            id: `e-${edge.from}-${edge.to}${edge.branch ? `-${edge.branch}` : ''}`,
            source: edge.from,
            target: edge.to,
            label: branchLabel,
            type: 'smoothstep',
            animated: false,
            style: { stroke: '#C0C0D0', strokeWidth: 1.5 },
            labelStyle: {
                fontSize: 11,
                fill: '#56566A',
                fontFamily: 'Inter, sans-serif',
                fontWeight: 500,
            },
            labelBgStyle: {
                fill: '#F5F4F0',
                fillOpacity: 0.9,
            },
            markerEnd: {
                type: 'arrowclosed',
                color: '#C0C0D0',
                width: 16,
                height: 16,
            },
            data: { branch: edge.branch },
        };
    });

    return { nodes: rfNodes, edges: rfEdges };
}

/**
 * React Flow nodes → updated story (syncs positions back)
 */
export function flowToStory(story, rfNodes) {
    const posMap = Object.fromEntries(rfNodes.map(n => [n.id, n.position]));
    return {
        ...story,
        nodes: story.nodes.map(node => ({
            ...node,
            _uiPosition: posMap[node.id] || node._uiPosition,
        })),
    };
}

/**
 * Create a new blank node of a given type, with a unique ID.
 */
export function createNode(type, position, existingNodes) {
    const count = existingNodes.filter(n => n.data.node.type === type).length;
    const id = `${type.toLowerCase().replace(/_/g, '-')}-${Date.now()}`;

    const defaults = {
        SCENE_OPEN:      { duration: 5, camera: { type: 'aerial', fov: 60, orbit: true, orbitSpeed: 0.04 } },
        CHARACTER_MOVE:  { character: '', action: 'walk', duration: 8, path: [], camera: { type: 'chase', distance: 20, height: 10 } },
        VEHICLE_ENTER:   { character: '', vehicle: 'av-pod', duration: 5 },
        ZOOM_TO_UI:      { vehicle: 'av-pod', screen: '', uiComponent: '', zoomDuration: 2, resumeOn: 'submit' },
        INTERACTIVE:     { branches: [] },
        BRANCH:          { branches: [] },
        WAIT:            { duration: 3 },
        SCENE_END:       { duration: 5, camera: { type: 'pull_back', duration: 4 } },
    };

    return {
        id,
        type: 'storyNode',
        position,
        data: {
            node: {
                id,
                type,
                label: `New ${type.replace(/_/g, ' ').toLowerCase()}`,
                next: null,
                transition: { in: 'fade', out: 'fade' },
                overlays: [],
                ...defaults[type],
            },
        },
    };
}

import { useState, useCallback, useEffect } from 'react';
import {
    ReactFlow, Background, Controls, MiniMap,
    useNodesState, useEdgesState, addEdge,
    useReactFlow, ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { StoryNode }       from '../builder/StoryNode.jsx';
import { NodePalette }     from '../builder/NodePalette.jsx';
import { PropertiesPanel } from '../builder/PropertiesPanel.jsx';
import { storyToFlow, createNode } from '../builder/storyToFlow.js';
import { Button } from '../design-system/index.js';
import styles from './BuilderPage.module.css';

/* ── Custom node registry ────────────────────────────────────────────── */
const NODE_TYPES = { storyNode: StoryNode };

/* ── Minimap node colour by story type ──────────────────────────────── */
const MINIMAP_COLORS = {
    SCENE_OPEN:     '#5457E5',
    CHARACTER_MOVE: '#16A34A',
    VEHICLE_ENTER:  '#2563EB',
    ZOOM_TO_UI:     '#C27803',
    INTERACTIVE:    '#DB2777',
    BRANCH:         '#7C3AED',
    WAIT:           '#64748B',
    SCENE_END:      '#DC2626',
};

/* ─────────────────────────────────────────────────────────────────────
   BuilderCanvas — inner component (needs ReactFlowProvider in scope)
───────────────────────────────────────────────────────────────────── */
function BuilderCanvas() {
    const [meta, setMeta]                   = useState(null);   // story metadata
    const [title, setTitle]                 = useState('Untitled Story');
    const [nodes, setNodes, onNodesChange]  = useNodesState([]);
    const [edges, setEdges, onEdgesChange]  = useEdgesState([]);
    const [selectedNodeId, setSelectedNodeId] = useState(null);
    const [isLoading, setIsLoading]         = useState(true);
    const [saveFlash, setSaveFlash]         = useState(false);

    const { screenToFlowPosition } = useReactFlow();

    /* Derive selected node — always fresh from current nodes state */
    const selectedNode = nodes.find(n => n.id === selectedNodeId) ?? null;

    /* ── Load sarah.story.json on mount ─────────────────────────────── */
    useEffect(() => {
        fetch('/stories/sarah.story.json')
            .then(r => r.json())
            .then(data => {
                setMeta(data);
                setTitle(data.title || 'Untitled Story');
                const { nodes: rfNodes, edges: rfEdges } = storyToFlow(data);
                setNodes(rfNodes);
                setEdges(rfEdges);
                setIsLoading(false);
            })
            .catch(err => {
                console.error('[BuilderPage] Failed to load story:', err);
                setIsLoading(false);
            });
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    /* ── Connect two nodes ──────────────────────────────────────────── */
    const onConnect = useCallback((params) => {
        const branchId = params.sourceHandle || null;
        const newEdge = {
            ...params,
            id: `e-${params.source}-${params.target}${branchId ? `-${branchId}` : ''}`,
            type: 'smoothstep',
            animated: false,
            style: { stroke: '#C0C0D0', strokeWidth: 1.5 },
            markerEnd: { type: 'arrowclosed', color: '#C0C0D0', width: 16, height: 16 },
            data: { branch: branchId },
        };
        setEdges(eds => addEdge(newEdge, eds));
    }, [setEdges]);

    /* ── Node / pane click ──────────────────────────────────────────── */
    const onNodeClick   = useCallback((_, node) => setSelectedNodeId(node.id), []);
    const onPaneClick   = useCallback(()        => setSelectedNodeId(null),     []);

    /* ── Add node from palette ──────────────────────────────────────── */
    const handleAddNode = useCallback((type) => {
        const position = screenToFlowPosition({
            x: window.innerWidth  / 2 + (Math.random() * 120 - 60),
            y: window.innerHeight / 2 + (Math.random() * 120 - 60),
        });
        const newNode = createNode(type, position, nodes);
        setNodes(nds => [...nds, newNode]);
        setSelectedNodeId(newNode.id);
    }, [nodes, setNodes, screenToFlowPosition]);

    /* ── Update node data (from PropertiesPanel) ────────────────────── */
    const handleNodeUpdate = useCallback((nodeId, patch) => {
        setNodes(nds => nds.map(n =>
            n.id !== nodeId
                ? n
                : { ...n, data: { node: { ...n.data.node, ...patch } } }
        ));
    }, [setNodes]);

    /* ── Delete node + its connected edges ──────────────────────────── */
    const handleNodeDelete = useCallback((nodeId) => {
        setNodes(nds => nds.filter(n => n.id !== nodeId));
        setEdges(eds => eds.filter(e => e.source !== nodeId && e.target !== nodeId));
        setSelectedNodeId(null);
    }, [setNodes, setEdges]);

    /* ── Save → download JSON ───────────────────────────────────────── */
    const handleSave = useCallback(() => {
        const storyNodes = nodes.map(n => ({
            ...n.data.node,
            _uiPosition: n.position,
        }));
        const storyEdges = edges.map(e => ({
            from: e.source,
            to:   e.target,
            ...(e.data?.branch ? { branch: e.data.branch } : {}),
        }));

        const savedStory = {
            ...(meta || {}),
            title,
            nodes: storyNodes,
            edges: storyEdges,
        };

        const blob = new Blob([JSON.stringify(savedStory, null, 2)], { type: 'application/json' });
        const url  = URL.createObjectURL(blob);
        const a    = document.createElement('a');
        a.href     = url;
        a.download = `${savedStory.id || 'story'}.story.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        /* Flash save button */
        setSaveFlash(true);
        setTimeout(() => setSaveFlash(false), 1200);
    }, [nodes, edges, meta, title]);

    /* ─────────────────────────────────────────────────────────────────
       Render
    ───────────────────────────────────────────────────────────────── */
    return (
        <div className={styles.page}>

            {/* ── Topbar ── */}
            <header className={styles.topbar}>
                <div className={styles.topbarLeft}>
                    <span className={styles.logo}>◈</span>
                    <span className={styles.appName}>Story Builder</span>
                    <div className={styles.divider} />
                    <input
                        className={styles.storyTitle}
                        value={title}
                        onChange={e => setTitle(e.target.value)}
                        spellCheck={false}
                        aria-label="Story title"
                    />
                </div>

                <div className={styles.topbarCenter}>
                    <span className={styles.statChip}>{nodes.length} nodes</span>
                    <span className={styles.statChip}>{edges.length} edges</span>
                </div>

                <div className={styles.topbarRight}>
                    <Button
                        variant={saveFlash ? 'primary' : 'ghost'}
                        onClick={handleSave}
                    >
                        {saveFlash ? '✓ Saved' : 'Save JSON ↓'}
                    </Button>
                    <Button variant="secondary" onClick={() => window.open('/3d',  '_blank')}>
                        ▶ 3D
                    </Button>
                    <Button variant="primary"   onClick={() => window.open('/web', '_blank')}>
                        ▶ Web
                    </Button>
                </div>
            </header>

            {/* ── Body ── */}
            <div className={styles.body}>

                {/* Left: node palette */}
                <NodePalette onAddNode={handleAddNode} />

                {/* Center: React Flow canvas */}
                <div className={styles.canvas}>
                    {isLoading ? (
                        <div className={styles.loading}>
                            <span className={styles.loadingDot} />
                            <span>Loading story…</span>
                        </div>
                    ) : (
                        <ReactFlow
                            nodes={nodes}
                            edges={edges}
                            onNodesChange={onNodesChange}
                            onEdgesChange={onEdgesChange}
                            onConnect={onConnect}
                            onNodeClick={onNodeClick}
                            onPaneClick={onPaneClick}
                            nodeTypes={NODE_TYPES}
                            fitView
                            fitViewOptions={{ padding: 0.18 }}
                            deleteKeyCode="Delete"
                            minZoom={0.15}
                            maxZoom={2.5}
                            proOptions={{ hideAttribution: true }}
                        >
                            <Background
                                variant="dots"
                                gap={24}
                                size={1.2}
                                color="rgba(0,0,0,0.10)"
                            />

                            <Controls
                                showInteractive={false}
                                style={{
                                    boxShadow:    'var(--shadow-sm)',
                                    borderRadius: 'var(--radius-md)',
                                    border:       '1px solid var(--color-border)',
                                    overflow:     'hidden',
                                    bottom:       16,
                                    left:         16,
                                }}
                            />

                            <MiniMap
                                nodeColor={n => MINIMAP_COLORS[n.data?.node?.type] ?? '#C0C0D0'}
                                maskColor="rgba(245,244,240,0.65)"
                                style={{
                                    background:   'var(--color-surface-1)',
                                    border:       '1px solid var(--color-border)',
                                    borderRadius: 'var(--radius-md)',
                                    bottom:       16,
                                    right:        16,
                                }}
                            />
                        </ReactFlow>
                    )}
                </div>

                {/* Right: properties panel */}
                <PropertiesPanel
                    node={selectedNode}
                    onUpdate={handleNodeUpdate}
                    onDelete={handleNodeDelete}
                />
            </div>
        </div>
    );
}

/* ─────────────────────────────────────────────────────────────────────
   BuilderPage — public export, wraps in ReactFlowProvider
───────────────────────────────────────────────────────────────────── */
export function BuilderPage() {
    return (
        <ReactFlowProvider>
            <BuilderCanvas />
        </ReactFlowProvider>
    );
}

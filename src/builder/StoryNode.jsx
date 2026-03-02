import { Handle, Position } from '@xyflow/react';
import { Badge } from '../design-system/index.js';
import styles from './StoryNode.module.css';

const META_EXTRACTORS = {
    SCENE_OPEN:      n => [n.duration && `${n.duration}s`, n.camera?.type].filter(Boolean),
    CHARACTER_MOVE:  n => [n.character, n.action && `🚶 ${n.action}`, n.duration && `${n.duration}s`].filter(Boolean),
    VEHICLE_ENTER:   n => [n.character, n.vehicle].filter(Boolean),
    ZOOM_TO_UI:      n => [n.uiComponent, n.zoomDuration && `${n.zoomDuration}s zoom`].filter(Boolean),
    INTERACTIVE:     n => n.branches?.map(b => b.label) || [],
    BRANCH:          n => n.branches?.map(b => b.label) || [],
    WAIT:            n => [n.duration && `${n.duration}s`].filter(Boolean),
    SCENE_END:       n => [n.duration && `${n.duration}s`, n.camera?.type].filter(Boolean),
};

export function StoryNode({ data, selected }) {
    const { node } = data;
    const meta = (META_EXTRACTORS[node.type] || (() => []))(node);
    const hasBranches = node.branches?.length > 0;

    return (
        <div className={`${styles.node} ${selected ? styles.selected : ''}`}>
            {/* Target handle (input) */}
            <Handle
                type="target"
                position={Position.Left}
                className={styles.handle}
                style={{ left: -6 }}
            />

            {/* Colored top stripe */}
            <div className={`${styles.stripe} ${styles[`stripe-${node.type}`]}`} />

            {/* Header: badge */}
            <div className={styles.header}>
                <Badge nodeType={node.type} dot />
            </div>

            {/* Label */}
            <div className={styles.label}>{node.label || node.id}</div>

            {/* Meta chips */}
            {meta.length > 0 && (
                <div className={styles.meta}>
                    {meta.slice(0, 3).map((m, i) => (
                        <span key={i} className={styles.metaItem}>{m}</span>
                    ))}
                </div>
            )}

            {/* Source handles */}
            {hasBranches ? (
                // One handle per branch, spread vertically
                node.branches.map((branch, i) => (
                    <Handle
                        key={branch.id}
                        id={branch.id}
                        type="source"
                        position={Position.Right}
                        className={styles.handle}
                        style={{
                            right: -6,
                            top: `${((i + 1) / (node.branches.length + 1)) * 100}%`,
                        }}
                    />
                ))
            ) : (
                <Handle
                    type="source"
                    position={Position.Right}
                    className={styles.handle}
                    style={{ right: -6 }}
                />
            )}
        </div>
    );
}

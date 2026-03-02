import styles from './NodePalette.module.css';

const NODE_CATALOG = [
    {
        section: 'Scene',
        nodes: [
            { type: 'SCENE_OPEN',     label: 'Scene Open',     desc: 'Opens with camera + atmosphere' },
            { type: 'SCENE_END',      label: 'Scene End',      desc: 'Closing sequence, pull back' },
        ],
    },
    {
        section: 'Characters',
        nodes: [
            { type: 'CHARACTER_MOVE', label: 'Character Move', desc: 'Follow character along a path' },
            { type: 'VEHICLE_ENTER',  label: 'Vehicle Enter',  desc: 'Character boards AV pod' },
        ],
    },
    {
        section: 'Interaction',
        nodes: [
            { type: 'ZOOM_TO_UI',    label: 'Zoom → UI',      desc: 'Zoom into AV screen → web UI' },
            { type: 'INTERACTIVE',   label: 'Interactive',     desc: 'Story pauses, user picks branch' },
            { type: 'BRANCH',        label: 'Branch',          desc: 'Split story into paths' },
        ],
    },
    {
        section: 'Utility',
        nodes: [
            { type: 'WAIT',          label: 'Wait',            desc: 'Hold for duration or trigger' },
        ],
    },
];

export function NodePalette({ onAddNode }) {
    return (
        <aside className={styles.palette}>
            <div className={styles.header}>
                <span className={styles.title}>Node Types</span>
            </div>
            <div className={styles.body}>
                {NODE_CATALOG.map(section => (
                    <div key={section.section} className={styles.section}>
                        <div className={styles.sectionLabel}>{section.section}</div>
                        {section.nodes.map(item => (
                            <button
                                key={item.type}
                                className={styles.nodeCard}
                                onClick={() => onAddNode(item.type)}
                                title={`Add ${item.label}`}
                            >
                                <div className={`${styles.stripe} ${styles[`stripe-${item.type}`]}`} />
                                <div className={styles.cardInfo}>
                                    <span className={styles.cardLabel}>{item.label}</span>
                                    <span className={styles.cardDesc}>{item.desc}</span>
                                </div>
                                <span className={styles.addIcon}>+</span>
                            </button>
                        ))}
                    </div>
                ))}
            </div>
        </aside>
    );
}

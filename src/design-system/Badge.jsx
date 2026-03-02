import styles from './Badge.module.css';

const NODE_TYPE_LABELS = {
    SCENE_OPEN:      'Scene Open',
    CHARACTER_MOVE:  'Character',
    VEHICLE_ENTER:   'Vehicle Enter',
    ZOOM_TO_UI:      'Zoom → UI',
    INTERACTIVE:     'Interactive',
    BRANCH:          'Branch',
    WAIT:            'Wait',
    SCENE_END:       'Scene End',
};

export function Badge({
    variant   = 'default',   // 'default'|'accent'|'success'|'warning'|'error'|'info'
    nodeType,                 // if provided, auto-colors and labels for node type
    dot       = false,
    children,
    className = '',
    ...props
}) {
    // Node type badge — auto variant and label
    if (nodeType) {
        const cls = [styles.badge, styles[`node-${nodeType}`], className].filter(Boolean).join(' ');
        return (
            <span className={cls} {...props}>
                {dot && <span className={styles.dot} />}
                {children || NODE_TYPE_LABELS[nodeType] || nodeType}
            </span>
        );
    }

    const cls = [styles.badge, styles[variant], className].filter(Boolean).join(' ');
    return (
        <span className={cls} {...props}>
            {dot && <span className={styles.dot} />}
            {children}
        </span>
    );
}

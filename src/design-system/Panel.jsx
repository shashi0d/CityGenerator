import { useState } from 'react';
import styles from './Panel.module.css';

export function Panel({ children, className = '', ...props }) {
    return (
        <div className={`${styles.panel} ${className}`} {...props}>
            {children}
        </div>
    );
}

Panel.Header = function PanelHeader({ title, subtitle, icon, actions, children }) {
    return (
        <div className={styles.header}>
            <div className={styles.headerLeft}>
                {icon && <span>{icon}</span>}
                <div>
                    {title && <div className={styles.title}>{title}</div>}
                    {subtitle && <div className={styles.subtitle}>{subtitle}</div>}
                </div>
                {children}
            </div>
            {actions && <div className={styles.headerActions}>{actions}</div>}
        </div>
    );
};

Panel.Body = function PanelBody({ children, className = '', ...props }) {
    return <div className={`${styles.body} ${className}`} {...props}>{children}</div>;
};

Panel.Section = function PanelSection({ label, children, className = '' }) {
    return (
        <div className={`${styles.section} ${className}`}>
            {label && <div className={styles.sectionLabel}>{label}</div>}
            <div className={styles.row}>{children}</div>
        </div>
    );
};

/** Collapsible section within a Panel */
Panel.Collapse = function PanelCollapse({ label, icon, defaultOpen = true, children }) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <>
            <div className={styles.collapseHeader} onClick={() => setOpen(o => !o)}>
                <div className={styles.headerLeft}>
                    {icon && <span>{icon}</span>}
                    <span className={styles.title}>{label}</span>
                </div>
                <span className={`${styles.collapseIcon} ${open ? styles.open : ''}`}>▶</span>
            </div>
            {open && (
                <div className={styles.collapseBody}>
                    <div className={styles.section}>
                        <div className={styles.row}>{children}</div>
                    </div>
                </div>
            )}
        </>
    );
};

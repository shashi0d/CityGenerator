import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import styles from './Modal.module.css';

export function Modal({
    open,
    onClose,
    title,
    size = 'default',   // 'default' | 'wide' | 'full'
    footer,
    children,
}) {
    // Close on Escape
    useEffect(() => {
        if (!open) return;
        const handler = (e) => { if (e.key === 'Escape') onClose?.(); };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [open, onClose]);

    if (!open) return null;

    return createPortal(
        <div className={styles.overlay} onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
            <div
                className={`${styles.dialog} ${size !== 'default' ? styles[size] : ''}`}
                role="dialog"
                aria-modal="true"
            >
                <div className={styles.header}>
                    <span className={styles.title}>{title}</span>
                    <button className={styles.closeBtn} onClick={onClose} aria-label="Close">✕</button>
                </div>
                <div className={styles.body}>{children}</div>
                {footer && <div className={styles.footer}>{footer}</div>}
            </div>
        </div>,
        document.body
    );
}

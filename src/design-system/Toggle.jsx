import { useState } from 'react';
import styles from './Toggle.module.css';

export function Toggle({
    label,
    hint,
    checked,
    defaultChecked = false,
    onChange,
    disabled = false,
}) {
    const [internal, setInternal] = useState(defaultChecked);
    const isOn = checked !== undefined ? checked : internal;

    const toggle = () => {
        if (disabled) return;
        const next = !isOn;
        setInternal(next);
        onChange?.(next);
    };

    return (
        <div
            className={`${styles.wrapper} ${disabled ? styles.disabled : ''}`}
            onClick={toggle}
            role="switch"
            aria-checked={isOn}
            tabIndex={disabled ? -1 : 0}
            onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } }}
        >
            {label && (
                <div className={styles.labelGroup}>
                    <span className={styles.label}>{label}</span>
                    {hint && <span className={styles.hint}>{hint}</span>}
                </div>
            )}
            <div className={`${styles.track} ${isOn ? styles.on : ''}`}>
                <div className={styles.thumb} />
            </div>
        </div>
    );
}

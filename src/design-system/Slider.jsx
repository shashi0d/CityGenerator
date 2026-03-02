import { useState, useCallback } from 'react';
import styles from './Slider.module.css';

export function Slider({
    label,
    min   = 0,
    max   = 100,
    step  = 1,
    value,
    defaultValue = 50,
    unit  = '',
    onChange,
    ...props
}) {
    const [internal, setInternal] = useState(defaultValue);
    const current = value !== undefined ? value : internal;

    const handleChange = useCallback((e) => {
        const v = Number(e.target.value);
        setInternal(v);
        onChange?.(v);
    }, [onChange]);

    const pct = ((current - min) / (max - min)) * 100;

    return (
        <div className={styles.field}>
            {label && (
                <div className={styles.labelRow}>
                    <span className={styles.label}>{label}</span>
                    <span className={styles.value}>{current}{unit}</span>
                </div>
            )}
            <div className={styles.track}>
                <div className={styles.fill} style={{ width: `${pct}%` }} />
                <input
                    type="range"
                    className={styles.range}
                    min={min} max={max} step={step}
                    value={current}
                    onChange={handleChange}
                    {...props}
                />
                <div className={styles.thumb} style={{ left: `${pct}%` }} />
            </div>
        </div>
    );
}

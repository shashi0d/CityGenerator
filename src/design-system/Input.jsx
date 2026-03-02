import styles from './Input.module.css';

export function Input({
    label,
    hint,
    error,
    prefix,
    suffix,
    multiline = false,
    className = '',
    ...props
}) {
    const hasError  = Boolean(error);
    const hasPrefix = Boolean(prefix);
    const hasSuffix = Boolean(suffix);

    const inputCls = [
        styles.input,
        multiline && styles.textarea,
        hasError  && styles.error,
        className,
    ].filter(Boolean).join(' ');

    const wrapperCls = [
        styles.wrapper,
        hasPrefix && styles.hasPrefix,
        hasSuffix && styles.hasSuffix,
    ].filter(Boolean).join(' ');

    const Tag = multiline ? 'textarea' : 'input';

    return (
        <div className={styles.field}>
            {label && <label className={styles.label}>{label}</label>}
            <div className={wrapperCls}>
                {prefix && <span className={styles.prefix}>{prefix}</span>}
                <Tag className={inputCls} {...props} />
                {suffix && <span className={styles.suffix}>{suffix}</span>}
            </div>
            {error && <span className={styles.errorMsg}>{error}</span>}
            {hint && !error && <span className={styles.hint}>{hint}</span>}
        </div>
    );
}

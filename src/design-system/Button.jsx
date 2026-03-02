import styles from './Button.module.css';

/**
 * Button
 *
 * @param {'primary'|'secondary'|'ghost'|'danger'} variant
 * @param {'sm'|'md'|'lg'} size
 * @param {boolean} loading
 * @param {boolean} iconOnly
 * @param {boolean} fullWidth
 * @param {React.ReactNode} children
 */
export function Button({
    variant  = 'secondary',
    size     = 'md',
    loading  = false,
    iconOnly = false,
    fullWidth= false,
    disabled = false,
    className= '',
    children,
    ...props
}) {
    const cls = [
        styles.btn,
        styles[variant],
        styles[size],
        iconOnly  && styles.iconOnly,
        fullWidth && styles.fullWidth,
        loading   && styles.loading,
        className,
    ].filter(Boolean).join(' ');

    return (
        <button className={cls} disabled={disabled || loading} {...props}>
            {loading && <span className={styles.spinner} />}
            {children}
        </button>
    );
}

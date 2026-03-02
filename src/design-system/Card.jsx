import styles from './Card.module.css';

export function Card({
    variant   = 'default',   // 'default' | 'glass' | 'elevated'
    padding   = 'md',        // 'none' | 'sm' | 'md' | 'lg'
    hoverable = false,
    selected  = false,
    className = '',
    children,
    ...props
}) {
    const cls = [
        styles.card,
        styles[`pad-${padding}`],
        variant !== 'default' && styles[variant],
        hoverable && styles.hoverable,
        selected  && styles.selected,
        className,
    ].filter(Boolean).join(' ');

    return <div className={cls} {...props}>{children}</div>;
}

Card.Header = function CardHeader({ children, className = '', ...props }) {
    return <div className={`${styles.header} ${className}`} {...props}>{children}</div>;
};

Card.Body = function CardBody({ children, className = '', ...props }) {
    return <div className={`${styles.body} ${className}`} {...props}>{children}</div>;
};

Card.Footer = function CardFooter({ children, className = '', ...props }) {
    return <div className={`${styles.footer} ${className}`} {...props}>{children}</div>;
};

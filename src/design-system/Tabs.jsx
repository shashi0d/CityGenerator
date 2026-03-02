import { useState } from 'react';
import styles from './Tabs.module.css';

/**
 * Tabs
 * @param {{ id, label, icon?, content }[]} tabs
 * @param {'pill'|'underline'} variant
 */
export function Tabs({ tabs = [], variant = 'pill', defaultTab }) {
    const [active, setActive] = useState(defaultTab || tabs[0]?.id);
    const activeTab = tabs.find(t => t.id === active);

    return (
        <div className={`${styles.tabs} ${variant === 'underline' ? styles.underline : ''}`}>
            <div className={styles.list} role="tablist">
                {tabs.map(tab => (
                    <button
                        key={tab.id}
                        role="tab"
                        aria-selected={active === tab.id}
                        className={`${styles.tab} ${active === tab.id ? styles.active : ''}`}
                        onClick={() => setActive(tab.id)}
                    >
                        {tab.icon && <span>{tab.icon}</span>}
                        {tab.label}
                    </button>
                ))}
            </div>
            {activeTab && (
                <div key={active} className={styles.panel} role="tabpanel">
                    {activeTab.content}
                </div>
            )}
        </div>
    );
}

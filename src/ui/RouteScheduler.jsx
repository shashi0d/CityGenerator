/**
 * RouteScheduler — fullscreen interactive route-planning panel.
 *
 * Features:
 *  - Full-screen layout: large destination card grid on left, ordered route on right
 *  - Each location shown as a big card with emoji, name, and type
 *  - Right panel: selected route with numbered dots + drag-to-reorder via @dnd-kit/sortable
 *  - Connecting lines between route stops
 *  - Estimated time display (rough 2 min per stop)
 *  - "Start Journey ▶" fires onStart(locationIds[])
 */

import React, { useState, useId } from 'react';
import {
    DndContext,
    closestCenter,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    DragOverlay,
} from '@dnd-kit/core';
import {
    SortableContext,
    sortableKeyboardCoordinates,
    useSortable,
    verticalListSortingStrategy,
    arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import styles from './RouteScheduler.module.css';

/* ── Sortable route-stop card ─────────────────────────────────────────── */

function SortableStop({ stop, onRemove }) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id: stop.id });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.35 : 1,
    };

    return (
        <div
            ref={setNodeRef}
            style={style}
            className={styles.routeStop}
            data-dragging={isDragging || undefined}
        >
            <span
                className={styles.dragHandle}
                {...attributes}
                {...listeners}
                title="Drag to reorder"
            >
                ⠿
            </span>
            <span className={styles.stopEmoji}>{stop.emoji}</span>
            <span className={styles.stopName}>{stop.name}</span>
            <button
                className={styles.removeBtn}
                onClick={() => onRemove(stop.id)}
                title="Remove stop"
                aria-label={`Remove ${stop.name}`}
            >
                ×
            </button>
        </div>
    );
}

/* ── Main component ───────────────────────────────────────────────────── */

/**
 * @param {{
 *   locations: Array<{id:string, name:string, emoji:string, type:string}>,
 *   onStart: (locationIds: string[]) => void,
 *   onClose?: () => void,
 * }} props
 */
export default function RouteScheduler({ locations = [], onStart, onClose }) {
    const [route, setRoute]       = useState([]);   // ordered array of location objects
    const [activeId, setActiveId] = useState(null); // for DragOverlay
    const dndId                   = useId();

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );

    /* ── Handlers ─────────────────────────────────────────────────────── */

    const addStop = (loc) => {
        if (route.length >= 6) return;
        if (route.find(s => s.id === loc.id)) return;
        setRoute(prev => [...prev, loc]);
    };

    const removeStop = (locId) => {
        setRoute(prev => prev.filter(s => s.id !== locId));
    };

    const handleDragStart = (event) => setActiveId(event.active.id);

    const handleDragEnd = (event) => {
        const { active, over } = event;
        setActiveId(null);
        if (active.id !== over?.id) {
            setRoute(prev => {
                const oldIdx = prev.findIndex(s => s.id === active.id);
                const newIdx = prev.findIndex(s => s.id === over.id);
                return arrayMove(prev, oldIdx, newIdx);
            });
        }
    };

    const handleDragCancel = () => setActiveId(null);

    const handleStart = () => {
        if (route.length === 0) return;
        onStart?.(route.map(s => s.id));
    };

    /* Estimated time: ~2 min per stop */
    const estMin     = route.length * 2;
    const inRoute    = new Set(route.map(s => s.id));
    const activeStop = route.find(s => s.id === activeId);

    return (
        <div className={styles.panel}>

            {/* ── Header ─────────────────────────────────────────── */}
            <div className={styles.header}>
                <div className={styles.headerTitle}>
                    <span className={styles.headerIcon}>🗺️</span>
                    <div>
                        <div className={styles.title}>Route Scheduler</div>
                        <div className={styles.subtitle}>Plan Sarah's autonomous journey through the city</div>
                    </div>
                </div>
                <div className={styles.headerMeta}>
                    <div className={styles.headerBadge}>
                        <span className={styles.headerBadgeDot} />
                        AV‑α7 · AUTONOMOUS READY
                    </div>
                    {onClose && (
                        <button className={styles.closeBtn} onClick={onClose} aria-label="Close">×</button>
                    )}
                </div>
            </div>

            {/* ── Body ───────────────────────────────────────────── */}
            <div className={styles.body}>

                {/* Left — Destination cards grid */}
                <div className={styles.leftPanel}>
                    <div className={styles.panelLabel}>Choose Destinations</div>
                    <div className={styles.locationGrid}>
                        {locations.map(loc => (
                            <button
                                key={loc.id}
                                className={styles.locationCard}
                                onClick={() => addStop(loc)}
                                disabled={inRoute.has(loc.id) || route.length >= 6}
                                data-added={inRoute.has(loc.id) || undefined}
                                title={inRoute.has(loc.id) ? 'Already in route' : `Add ${loc.name}`}
                            >
                                <span className={styles.locationCardBadge}>
                                    {inRoute.has(loc.id) ? '✓' : '+'}
                                </span>
                                <span className={styles.locationCardEmoji}>{loc.emoji}</span>
                                <span className={styles.locationCardName}>{loc.name}</span>
                                {loc.type && (
                                    <span className={styles.locationCardType}>{loc.type}</span>
                                )}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Divider */}
                <div className={styles.divider} />

                {/* Right — Selected route */}
                <div className={styles.rightPanel}>
                    <div className={styles.panelLabel}>Your Route</div>

                    {route.length === 0 ? (
                        <div className={styles.emptyState}>
                            <div className={styles.emptyIcon}>📍</div>
                            <div>Select destinations from the left panel</div>
                        </div>
                    ) : (
                        <DndContext
                            id={dndId}
                            sensors={sensors}
                            collisionDetection={closestCenter}
                            onDragStart={handleDragStart}
                            onDragEnd={handleDragEnd}
                            onDragCancel={handleDragCancel}
                        >
                            <SortableContext
                                items={route.map(s => s.id)}
                                strategy={verticalListSortingStrategy}
                            >
                                <div className={styles.routeList}>
                                    {route.map((stop, idx) => (
                                        <div key={stop.id} className={styles.stopRow}>
                                            <span className={styles.stopIndex}>{idx + 1}</span>
                                            <SortableStop stop={stop} onRemove={removeStop} />
                                        </div>
                                    ))}
                                </div>
                            </SortableContext>

                            <DragOverlay>
                                {activeStop ? (
                                    <div className={`${styles.routeStop} ${styles.routeStopDragOverlay}`}>
                                        <span className={styles.dragHandle}>⠿</span>
                                        <span className={styles.stopEmoji}>{activeStop.emoji}</span>
                                        <span className={styles.stopName}>{activeStop.name}</span>
                                    </div>
                                ) : null}
                            </DragOverlay>
                        </DndContext>
                    )}

                    {/* Footer: estimate + Start button */}
                    <div className={styles.footer}>
                        {route.length > 0 && (
                            <div className={styles.estimate}>
                                Est. {estMin} min · {route.length} stop{route.length !== 1 ? 's' : ''}
                            </div>
                        )}
                        <button
                            className={styles.startBtn}
                            onClick={handleStart}
                            disabled={route.length === 0}
                        >
                            Start Journey ▶
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

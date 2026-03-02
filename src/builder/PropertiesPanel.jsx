import { Badge, Input, Slider, Toggle, Button } from '../design-system/index.js';
import styles from './PropertiesPanel.module.css';

const CAMERA_TYPES     = ['aerial','chase','cinematic','locked','interior','pull_back','zoom_to_target'];
const TRANSITION_TYPES = ['cut','fade','dissolve','freeze','zoom_in','zoom_out'];
const CHARACTER_ACTIONS= ['idle','walk','run','enter_vehicle','sit','interact'];
const RESUME_OPTIONS   = ['submit','close','timer','advance'];
const UI_COMPONENTS    = ['route-scheduler','video-conferencing','job-coaching'];
const BRANCH_COLORS    = ['#5457E5','#16A34A','#2563EB','#C27803','#DB2777','#7C3AED','#64748B','#DC2626'];

export function PropertiesPanel({ node, onUpdate, onDelete }) {
    if (!node) {
        return (
            <aside className={styles.panel}>
                <div className={styles.empty}>
                    <span className={styles.emptyIcon}>✦</span>
                    <span className={styles.emptyText}>Select a node to edit its properties</span>
                </div>
            </aside>
        );
    }

    const n = node.data.node;
    const update = (patch) => onUpdate(node.id, patch);
    const updateCamera = (patch) => update({ camera: { ...n.camera, ...patch } });

    return (
        <aside className={styles.panel}>
            {/* ── Header ── */}
            <div className={styles.header}>
                <div className={styles.nodeId}>{n.id}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <Badge nodeType={n.type} dot />
                </div>
            </div>

            <div className={styles.body}>

                {/* ── General ── */}
                <div className={styles.section}>
                    <div className={styles.sectionLabel}>General</div>
                    <Input
                        label="Label"
                        value={n.label || ''}
                        onChange={e => update({ label: e.target.value })}
                    />
                    {n.duration !== undefined && (
                        <Slider
                            label="Duration"
                            min={0.5} max={30} step={0.5}
                            value={n.duration || 5}
                            unit="s"
                            onChange={v => update({ duration: v })}
                        />
                    )}
                    <Toggle
                        label="Auto-advance"
                        hint="Move to next node after duration"
                        checked={Boolean(n.duration && !n.branches?.length)}
                        onChange={() => {}}
                    />
                </div>

                {/* ── Camera ── */}
                {n.camera && (
                    <div className={styles.section}>
                        <div className={styles.sectionLabel}>Camera</div>
                        <SelectField
                            label="Type"
                            value={n.camera.type || 'aerial'}
                            options={CAMERA_TYPES}
                            onChange={v => updateCamera({ type: v })}
                        />
                        {n.camera.fov !== undefined && (
                            <Slider label="FOV" min={20} max={120} value={n.camera.fov || 60} unit="°"
                                onChange={v => updateCamera({ fov: v })} />
                        )}
                        {n.camera.distance !== undefined && (
                            <div className={styles.row2}>
                                <Slider label="Distance" min={5} max={80} value={n.camera.distance || 20} unit="u"
                                    onChange={v => updateCamera({ distance: v })} />
                                <Slider label="Height" min={2} max={40} value={n.camera.height || 10} unit="u"
                                    onChange={v => updateCamera({ height: v })} />
                            </div>
                        )}
                        {n.camera.type === 'aerial' && (
                            <Toggle label="Orbit" checked={Boolean(n.camera.orbit)}
                                onChange={v => updateCamera({ orbit: v })} />
                        )}
                        {n.camera.orbit && (
                            <Slider label="Orbit Speed" min={0.01} max={0.2} step={0.01}
                                value={n.camera.orbitSpeed || 0.04}
                                onChange={v => updateCamera({ orbitSpeed: v })} />
                        )}
                    </div>
                )}

                {/* ── Character ── */}
                {(n.character !== undefined || n.type === 'CHARACTER_MOVE') && (
                    <div className={styles.section}>
                        <div className={styles.sectionLabel}>Character</div>
                        <Input label="Character ID" value={n.character || ''} placeholder="e.g. sarah"
                            onChange={e => update({ character: e.target.value })} />
                        {n.action !== undefined && (
                            <SelectField label="Action" value={n.action || 'walk'}
                                options={CHARACTER_ACTIONS} onChange={v => update({ action: v })} />
                        )}
                        {n.path?.length > 0 && (
                            <div>
                                <div className={styles.sectionLabel} style={{ marginBottom: 6 }}>Path Waypoints</div>
                                {n.path.map((pt, i) => (
                                    <div key={i} className={styles.overlayItem} style={{ marginBottom: 4 }}>
                                        <span className={styles.overlayText}>{pt.label || `Point ${i + 1}`}</span>
                                        <span className={styles.overlayMeta}>{pt.x}, {pt.z}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* ── Vehicle / UI ── */}
                {(n.vehicle || n.type === 'ZOOM_TO_UI') && (
                    <div className={styles.section}>
                        <div className={styles.sectionLabel}>
                            {n.type === 'ZOOM_TO_UI' ? 'UI Handoff' : 'Vehicle'}
                        </div>
                        <Input label="Vehicle ID" value={n.vehicle || ''} placeholder="av-pod"
                            onChange={e => update({ vehicle: e.target.value })} />
                        {n.type === 'ZOOM_TO_UI' && <>
                            <Input label="Screen ID" value={n.screen || ''} placeholder="screen-route"
                                onChange={e => update({ screen: e.target.value })} />
                            <SelectField label="UI Component" value={n.uiComponent || ''}
                                options={UI_COMPONENTS} onChange={v => update({ uiComponent: v })} />
                            <Slider label="Zoom Duration" min={0.5} max={5} step={0.5}
                                value={n.zoomDuration || 2} unit="s"
                                onChange={v => update({ zoomDuration: v })} />
                            <SelectField label="Resume On" value={n.resumeOn || 'submit'}
                                options={RESUME_OPTIONS} onChange={v => update({ resumeOn: v })} />
                        </>}
                    </div>
                )}

                {/* ── Branches ── */}
                {n.branches?.length > 0 && (
                    <div className={styles.section}>
                        <div className={styles.sectionLabel}>Branches ({n.branches.length})</div>
                        {n.branches.map((b, i) => (
                            <div key={b.id} className={styles.branchItem}>
                                <div className={styles.branchDot} style={{ background: BRANCH_COLORS[i % BRANCH_COLORS.length] }} />
                                <span className={styles.branchLabel}>{b.label}</span>
                                <span className={styles.branchNext}>→ {b.next}</span>
                            </div>
                        ))}
                    </div>
                )}

                {/* ── Overlays ── */}
                {n.overlays?.length > 0 && (
                    <div className={styles.section}>
                        <div className={styles.sectionLabel}>Overlays ({n.overlays.length})</div>
                        {n.overlays.map((ov, i) => (
                            <div key={i} className={styles.overlayItem}>
                                <span className={styles.overlayText}>"{ov.text}"</span>
                                <span className={styles.overlayMeta}>+{ov.triggerAt}s · {ov.duration}s</span>
                            </div>
                        ))}
                    </div>
                )}

                {/* ── Transitions ── */}
                <div className={styles.section}>
                    <div className={styles.sectionLabel}>Transition</div>
                    <div className={styles.row2}>
                        <SelectField label="In" value={n.transition?.in || 'fade'}
                            options={TRANSITION_TYPES}
                            onChange={v => update({ transition: { ...n.transition, in: v } })} />
                        <SelectField label="Out" value={n.transition?.out || 'fade'}
                            options={TRANSITION_TYPES}
                            onChange={v => update({ transition: { ...n.transition, out: v } })} />
                    </div>
                </div>

            </div>

            {/* ── Footer: delete ── */}
            <div className={styles.footer}>
                <Button variant="danger" fullWidth onClick={() => onDelete(node.id)}>
                    Delete Node
                </Button>
            </div>
        </aside>
    );
}

/* ── Inline select (design system doesn't have Select yet) ───────────── */
function SelectField({ label, value, options, onChange }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {label && (
                <label style={{
                    fontSize: 11, fontWeight: 500, textTransform: 'uppercase',
                    letterSpacing: '0.04em', color: 'var(--color-text-secondary)',
                }}>
                    {label}
                </label>
            )}
            <select
                value={value}
                onChange={e => onChange(e.target.value)}
                style={{
                    height: 36, padding: '0 12px',
                    background: 'var(--color-surface-2)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 12,
                    color: 'var(--color-text-primary)',
                    fontFamily: 'var(--font-sans)',
                    fontSize: 14,
                    outline: 'none',
                    cursor: 'pointer',
                    appearance: 'none',
                    backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' stroke='%238E8EA8' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E")`,
                    backgroundRepeat: 'no-repeat',
                    backgroundPosition: 'right 12px center',
                    paddingRight: 32,
                }}
            >
                {options.map(opt => (
                    <option key={opt} value={opt}>{opt}</option>
                ))}
            </select>
        </div>
    );
}

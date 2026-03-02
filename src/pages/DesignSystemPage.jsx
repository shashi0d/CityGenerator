import { useState } from 'react';
import '../design-system/globals.css';
import {
    Button, Card, Input, Slider, Toggle, Badge, Panel, Tabs, Modal
} from '../design-system/index.js';

const NODE_TYPES = ['SCENE_OPEN','CHARACTER_MOVE','VEHICLE_ENTER','ZOOM_TO_UI','INTERACTIVE','BRANCH','WAIT','SCENE_END'];

export function DesignSystemPage() {
    const [modalOpen, setModalOpen] = useState(false);
    const [toggleA, setToggleA] = useState(true);
    const [sliderVal, setSliderVal] = useState(42);

    return (
        <div style={{
            height: '100%',
            overflowY: 'auto',
            overflowX: 'hidden',
            background: 'var(--color-bg)',
            padding: '48px 40px',
        }}>
            {/* ── Header ── */}
            <div style={{ marginBottom: 56 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                    <div style={{
                        width: 32, height: 32, borderRadius: 10,
                        background: 'linear-gradient(135deg, #6366F1, #818CF8)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 16,
                    }}>◈</div>
                    <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                        Story System
                    </span>
                </div>
                <h1 style={{ fontSize: 36, fontWeight: 700, letterSpacing: '-0.03em', color: 'var(--color-text-primary)', marginBottom: 8 }}>
                    Design System
                </h1>
                <p style={{ fontSize: 15, color: 'var(--color-text-secondary)', lineHeight: 1.6, maxWidth: 520 }}>
                    Fluid · Minimal · Soft Curves. Every component used across the Story Builder, 3D Renderer, and Scroll Renderer.
                </p>
            </div>

            <Divider label="Color Tokens" />

            {/* ── Color Palette ── */}
            <Section>
                <ColorRow label="Surfaces">
                    {[
                        { name: 'bg',        color: '#F5F4F0' },
                        { name: 'surface-1', color: '#FFFFFF' },
                        { name: 'surface-2', color: '#F0EFEB' },
                        { name: 'surface-3', color: '#E8E6E1' },
                        { name: 'surface-4', color: '#DDDBD6' },
                    ].map(c => <ColorSwatch key={c.name} {...c} />)}
                </ColorRow>
                <ColorRow label="Accent & Text">
                    {[
                        { name: 'accent',      color: '#5457E5' },
                        { name: 'accent-hover', color: '#4345CC' },
                        { name: 'text-pri',    color: '#18181F' },
                        { name: 'text-sec',    color: '#56566A' },
                        { name: 'text-muted',  color: '#8E8EA8' },
                    ].map(c => <ColorSwatch key={c.name} {...c} />)}
                </ColorRow>
                <ColorRow label="Semantic">
                    {[
                        { name: 'success', color: '#16A34A' },
                        { name: 'warning', color: '#C27803' },
                        { name: 'error',   color: '#DC2626' },
                        { name: 'info',    color: '#2563EB' },
                    ].map(c => <ColorSwatch key={c.name} {...c} />)}
                </ColorRow>
            </Section>

            <Divider label="Typography" />

            <Section>
                <Card padding="lg">
                    {[
                        { size: 48, weight: 700, label: '3xl · Bold',     text: 'Story Builder' },
                        { size: 32, weight: 700, label: '2xl · Bold',     text: 'Scene Configuration' },
                        { size: 24, weight: 600, label: 'xl · Semibold',  text: 'Camera Properties' },
                        { size: 20, weight: 500, label: 'lg · Medium',    text: 'Character Actions' },
                        { size: 16, weight: 400, label: 'md · Regular',   text: 'Select a node to edit its properties' },
                        { size: 14, weight: 400, label: 'base · Regular', text: 'Drag nodes to rearrange the story flow' },
                        { size: 12, weight: 500, label: 'sm · Medium',    text: 'NODE TYPE · UPPERCASE LABEL' },
                        { size: 11, weight: 400, label: 'xs · Regular',   text: 'Hint text and metadata annotations' },
                    ].map(({ size, weight, label, text }) => (
                        <div key={label} style={{ display: 'flex', alignItems: 'baseline', gap: 24, marginBottom: 16 }}>
                            <span style={{ fontSize: 10, color: 'var(--color-text-muted)', fontFamily: 'var(--font-mono)', width: 120, flexShrink: 0, textAlign: 'right' }}>{label}</span>
                            <span style={{ fontSize: size, fontWeight: weight, color: 'var(--color-text-primary)', lineHeight: 1.2 }}>{text}</span>
                        </div>
                    ))}
                    <div style={{ marginTop: 8, paddingTop: 16, borderTop: '1px solid var(--color-border)' }}>
                        <span style={{ fontSize: 10, color: 'var(--color-text-muted)', fontFamily: 'var(--font-mono)', display: 'block', marginBottom: 8 }}>Mono</span>
                        <code style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--color-text-accent)', background: 'var(--color-accent-subtle)', padding: '6px 10px', borderRadius: 6 }}>
                            n1-aerial → n2-follow-sarah → n3-av-arrives
                        </code>
                    </div>
                </Card>
            </Section>

            <Divider label="Buttons" />

            <Section>
                <Row wrap>
                    <Button variant="primary">Primary Action</Button>
                    <Button variant="secondary">Secondary</Button>
                    <Button variant="ghost">Ghost Button</Button>
                    <Button variant="danger">Delete Node</Button>
                    <Button variant="primary" loading>Saving...</Button>
                    <Button variant="secondary" disabled>Disabled</Button>
                </Row>
                <Row wrap>
                    <Button variant="primary"   size="sm">Small Primary</Button>
                    <Button variant="secondary" size="sm">Small Secondary</Button>
                    <Button variant="primary"   size="lg">Large Primary</Button>
                    <Button variant="secondary" size="lg">Large Secondary</Button>
                </Row>
                <Row>
                    <Button variant="primary"   iconOnly size="md">+</Button>
                    <Button variant="secondary" iconOnly size="md">✕</Button>
                    <Button variant="ghost"     iconOnly size="md">⋯</Button>
                    <Button variant="ghost"     iconOnly size="sm">▶</Button>
                </Row>
            </Section>

            <Divider label="Badges — Node Types" />

            <Section>
                <Row wrap>
                    {NODE_TYPES.map(t => <Badge key={t} nodeType={t} dot />)}
                </Row>
                <Row wrap>
                    <Badge variant="default">Default</Badge>
                    <Badge variant="accent" dot>Active</Badge>
                    <Badge variant="success" dot>Running</Badge>
                    <Badge variant="warning" dot>Pending</Badge>
                    <Badge variant="error" dot>Failed</Badge>
                    <Badge variant="info" dot>Info</Badge>
                </Row>
            </Section>

            <Divider label="Form Controls" />

            <Section cols={2}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                    <Input label="Node Label" placeholder="e.g. Aerial City View" />
                    <Input label="Duration (seconds)" type="number" defaultValue="5" suffix="s" />
                    <Input label="Description" multiline placeholder="What happens in this scene..." rows={3} />
                    <Input label="Error State" placeholder="Something wrong" error="This field is required" />
                    <Input label="With Hint" placeholder="Enter node ID" hint="Must be unique across the story" />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
                    <Slider label="Camera FOV" min={20} max={120} value={sliderVal} unit="°" onChange={setSliderVal} />
                    <Slider label="Orbit Speed" min={0} max={1} step={0.01} defaultValue={0.04} unit="" />
                    <Slider label="Zoom Duration" min={0.5} max={5} step={0.5} defaultValue={2.5} unit="s" />
                    <Slider label="Cam Distance" min={5} max={100} defaultValue={20} unit="u" />

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 8 }}>
                        <Toggle label="Auto-advance" hint="Move to next node after duration" checked={toggleA} onChange={setToggleA} />
                        <Toggle label="Show overlays" defaultChecked={true} />
                        <Toggle label="Orbit camera" defaultChecked={false} />
                        <Toggle label="Disabled option" disabled defaultChecked />
                    </div>
                </div>
            </Section>

            <Divider label="Tabs" />

            <Section>
                <Card padding="none">
                    <Tabs
                        variant="pill"
                        tabs={[
                            { id: 'camera',    label: 'Camera',    icon: '📷', content: <TabContent title="Camera" desc="Configure camera type, position, target, FOV, and transition behaviour for this node." /> },
                            { id: 'character', label: 'Character', icon: '🚶', content: <TabContent title="Character" desc="Define which character is active, their action (walk/idle/sit), path waypoints, and speed." /> },
                            { id: 'overlays',  label: 'Overlays',  icon: '💬', content: <TabContent title="Overlays" desc="Text that appears on screen during this node. Set trigger time, duration, position and style." /> },
                            { id: 'advanced',  label: 'Advanced',  icon: '⚙️', content: <TabContent title="Advanced" desc="Transition in/out types, resumeOn conditions, and renderer-specific hints." /> },
                        ]}
                    />
                </Card>

                <Card padding="none" style={{ marginTop: 16 }}>
                    <Tabs
                        variant="underline"
                        tabs={[
                            { id: 'nodes',  label: 'Nodes',  content: <TabContent title="Nodes"  desc="All story nodes listed." /> },
                            { id: 'assets', label: 'Assets', content: <TabContent title="Assets" desc="Characters and vehicles." /> },
                            { id: 'output', label: 'JSON',   content: <TabContent title="JSON"   desc="Live story output." /> },
                        ]}
                    />
                </Card>
            </Section>

            <Divider label="Cards" />

            <Section cols={3}>
                <Card padding="md" hoverable>
                    <Badge nodeType="SCENE_OPEN" dot style={{ marginBottom: 12 }} />
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>Aerial City View</div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Duration: 6s · Camera: Aerial · Orbit</div>
                </Card>
                <Card padding="md" hoverable selected>
                    <Badge nodeType="CHARACTER_MOVE" dot style={{ marginBottom: 12 }} />
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>Follow Sarah</div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Path: 4 waypoints · Chase cam</div>
                </Card>
                <Card variant="glass" padding="md" hoverable>
                    <Badge nodeType="ZOOM_TO_UI" dot style={{ marginBottom: 12 }} />
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>Route Scheduler</div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>UI: route-scheduler · Resume: submit</div>
                </Card>
            </Section>

            <Divider label="Panel" />

            <Section cols={2}>
                <Panel style={{ height: 380 }}>
                    <Panel.Header title="Properties" subtitle="n2-follow-sarah" icon="✦" />
                    <Panel.Body>
                        <Panel.Collapse label="Camera" icon="📷" defaultOpen>
                            <Slider label="FOV" min={20} max={120} defaultValue={65} unit="°" />
                            <Slider label="Distance" min={5} max={60} defaultValue={20} unit="u" />
                            <Slider label="Height" min={2} max={30} defaultValue={10} unit="u" />
                        </Panel.Collapse>
                        <Panel.Collapse label="Timing" icon="⏱" defaultOpen={false}>
                            <Slider label="Duration" min={1} max={30} defaultValue={12} unit="s" />
                            <Toggle label="Auto-advance" defaultChecked />
                        </Panel.Collapse>
                        <Panel.Collapse label="Transition" icon="🎬" defaultOpen={false}>
                            <Input label="Transition In" defaultValue="dissolve" />
                            <Input label="Transition Out" defaultValue="dissolve" />
                        </Panel.Collapse>
                    </Panel.Body>
                </Panel>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                    {/* Modal trigger */}
                    <Card padding="md">
                        <div style={{ fontWeight: 600, marginBottom: 8 }}>Modal</div>
                        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 12 }}>
                            Used for node detail editing and confirmations.
                        </p>
                        <Button variant="primary" onClick={() => setModalOpen(true)}>Open Node Editor</Button>
                    </Card>

                    {/* Radii reference */}
                    <Card padding="md">
                        <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 12 }}>Border Radius</div>
                        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
                            {[
                                { r: 4,    label: 'xs' },
                                { r: 8,    label: 'sm' },
                                { r: 12,   label: 'md' },
                                { r: 16,   label: 'lg' },
                                { r: 20,   label: 'xl' },
                                { r: 28,   label: '2xl' },
                                { r: 9999, label: 'full', w: 48 },
                            ].map(({ r, label, w }) => (
                                <div key={label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                                    <div style={{
                                        width: w || 32, height: 32,
                                        borderRadius: r,
                                        background: 'var(--color-surface-3)',
                                        border: '1px solid var(--color-border)',
                                    }} />
                                    <span style={{ fontSize: 10, color: 'var(--color-text-muted)', fontFamily: 'var(--font-mono)' }}>{label}</span>
                                </div>
                            ))}
                        </div>
                    </Card>
                </div>
            </Section>

            <div style={{ height: 64 }} />

            {/* ── Modal ── */}
            <Modal
                open={modalOpen}
                onClose={() => setModalOpen(false)}
                title="Edit Node — Follow Sarah"
                footer={
                    <>
                        <Button variant="ghost" onClick={() => setModalOpen(false)}>Cancel</Button>
                        <Button variant="primary" onClick={() => setModalOpen(false)}>Save Changes</Button>
                    </>
                }
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                    <Input label="Label" defaultValue="Follow Sarah — Her Day" />
                    <Input label="Character ID" defaultValue="sarah" />
                    <Slider label="Duration" min={1} max={30} defaultValue={12} unit="s" />
                    <Toggle label="Auto-advance after duration" defaultChecked />
                    <Input label="Next Node" defaultValue="n3-av-arrives" />
                </div>
            </Modal>
        </div>
    );
}

/* ── Internal helpers ─────────────────────────────────────────────────── */

function Divider({ label }) {
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, margin: '40px 0 24px' }}>
            <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>
                {label}
            </span>
            <div style={{ flex: 1, height: 1, background: 'var(--color-border)' }} />
        </div>
    );
}

function Section({ children, cols }) {
    return (
        <div style={{
            display: cols ? 'grid' : 'flex',
            flexDirection: cols ? undefined : 'column',
            gridTemplateColumns: cols ? `repeat(${cols}, 1fr)` : undefined,
            gap: 16,
            marginBottom: 8,
        }}>
            {children}
        </div>
    );
}

function Row({ children, wrap }) {
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: wrap ? 'wrap' : 'nowrap' }}>
            {children}
        </div>
    );
}

function ColorRow({ label, children }) {
    return (
        <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--color-text-muted)', marginBottom: 10 }}>{label}</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{children}</div>
        </div>
    );
}

function ColorSwatch({ name, color }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <div style={{ width: 48, height: 48, borderRadius: 12, background: color, border: '1px solid rgba(0,0,0,0.10)', boxShadow: '0 1px 4px rgba(0,0,0,0.07)' }} />
            <span style={{ fontSize: 10, color: 'var(--color-text-muted)', fontFamily: 'var(--font-mono)', textAlign: 'center' }}>{name}</span>
        </div>
    );
}

function TabContent({ title, desc }) {
    return (
        <div style={{ padding: '20px 16px' }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>{title}</div>
            <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.6 }}>{desc}</p>
        </div>
    );
}

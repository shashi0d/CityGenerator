/**
 * WebPage — Scroll-driven "A Day with Sarah" story.
 *
 * Architecture:
 *  • Three.js canvas → position:fixed, z-index:0, pointer-events:none
 *  • Scroll sections → position:relative, z-index:1, transparent background
 *  • Each section is a tall scrollBlock (260–400vh) + sticky inner slide (100vh)
 *  • window.scroll event checks getBoundingClientRect against viewport midpoint
 *  • Camera + story actions fire via WebScrollRenderer.setSection(idx)
 */

import React, {
    useState, useRef, useEffect, useCallback,
} from 'react';
import { createPortal } from 'react-dom';
import styles from './WebPage.module.css';
import { WebScrollRenderer } from '../renderer3d/WebScrollRenderer.js';
import RouteScheduler from '../ui/RouteScheduler.jsx';
import VideoPanel from '../ui/VideoPanel.jsx';
import LMSPanel from '../ui/LMSPanel.jsx';

/* ── Story data ───────────────────────────────────────────────────────── */

const CITY_LOCATIONS = [
    { id: 'pantry', name: 'Smart Pantry', emoji: '🛒', type: 'Grocery & Meals' },
    { id: 'gym', name: 'Wellness Hub', emoji: '🏋️', type: 'Fitness & Wellbeing' },
    { id: 'office', name: 'Career Hub', emoji: '💼', type: 'Job Coaching' },
    { id: 'school', name: 'Lincoln School', emoji: '🏫', type: 'Kids Pickup' },
    { id: 'cafe', name: 'Community Café', emoji: '☕', type: 'Video Conferencing' },
];

const STOP_META = {
    pantry: {
        title: 'Smart Pantry',
        desc: 'Sarah picks up her weekly meal kit and fresh produce — pre-ordered during the ride. The pantry system packed her items before arrival. No queue, no waiting.',
        action: null,
        color: '#D97706',
        icon: '🛒',
    },
    gym: {
        title: 'Wellness Hub',
        desc: 'A 30-minute fitness session while the AV waits nearby. The pod monitors her biometrics and adjusts the afternoon schedule around her cooldown window.',
        action: null,
        color: '#16A34A',
        icon: '🏋️',
    },
    office: {
        title: 'Career Hub',
        desc: "Sarah's job coach joins via video from the AV pod bay. Progress on her RN application is reviewed, a new interview slot booked, and CV updated — all in one session.",
        action: 'job-coaching',
        color: '#5457E5',
        icon: '💼',
    },
    school: {
        title: 'Lincoln School',
        desc: 'The kids board the AV at dismissal. Seat configurations adjust automatically. The route recalculates around after-school activities and dinner preferences.',
        action: null,
        color: '#7C3AED',
        icon: '🏫',
    },
    cafe: {
        title: 'Community Café',
        desc: 'Sarah joins a team video call from the café AV bay. Fresh coffee is waiting — ordered three minutes before arrival. The call ends just as she finishes her cup.',
        action: 'video-conferencing',
        color: '#0E9FA6',
        icon: '☕',
    },
};

const SERVICES = [
    { icon: '🎓', title: 'Learning Hub', desc: 'Nursing diploma modules between stops.', color: '#5457E5' },
    { icon: '📹', title: 'Video Conferencing', desc: 'Join calls and check-ins from the pod.', color: '#0E9FA6' },
    { icon: '🛒', title: 'Smart Pantry', desc: 'Order groceries for pickup along the route.', color: '#D97706' },
    { icon: '💼', title: 'Career Coaching', desc: 'Live advisor sessions while en route.', color: '#7C3AED' },
    { icon: '🏋️', title: 'Wellness Planning', desc: 'Track goals, schedule sessions dynamically.', color: '#16A34A' },
    { icon: '👶', title: 'Family Routing', desc: 'Pick up kids and adapt in real time.', color: '#DB2777' },
];

/**
 * Section heights in vh.
 * Tall sections give 3D transitions time to complete before the next one fires.
 */
const SECTION_HEIGHTS = [300, 280, 260, 400, 300, 250];

const CHAPTERS = [
    'The City', 'Boarding', 'Interior', 'Route', 'Journey', 'Complete',
];

/* ── Main Component ───────────────────────────────────────────────────── */

export function WebPage() {
    const canvasRef = useRef(null);
    const rendererRef = useRef(null);
    const blockRefs = useRef([]);
    const activeSectionRef = useRef(0);   // avoids stale-closure in scroll handler

    const [status, setStatus] = useState('loading');
    const [loadMsg, setLoadMsg] = useState('Initialising…');
    const [activeSection, setActiveSection] = useState(0);
    const [route, setRoute] = useState(null);
    const [openModal, setOpenModal] = useState(null);
    const [scrollPct, setScrollPct] = useState(0);
    const [isDragging, setIsDragging] = useState(false);
    const [screenPortalTarget, setScreenPortalTarget] = useState(null); // CSS3D screen div
    const dragStart = useRef({ x: 0, y: 0 });

    /* ── Init renderer ─────────────────────────────────────────────────── */
    useEffect(() => {
        if (!canvasRef.current) return;
        const r = new WebScrollRenderer(canvasRef.current, {
            onLoading: (msg) => setLoadMsg(msg),
            onReady: () => {
                setStatus('ready');
                /* Re-apply the current section after init completes. */
                r._section = -1;
                r.setSection(activeSectionRef.current);
                /* Capture the CSS3D screen element for portaling */
                const el = r.getScreenDomElement();
                if (el) setScreenPortalTarget(el);
            },
            onError: () => setStatus('error'),
        });
        rendererRef.current = r;
        r.init().catch(() => setStatus('error'));
        return () => { r.dispose(); rendererRef.current = null; };
    }, []);

    /* ── Override globals.css body { overflow: hidden } ────────────────── */
    useEffect(() => {
        const html = document.documentElement;
        const body = document.body;
        const root = document.getElementById('root');

        const prev = {
            htmlOverflow: html.style.overflow,
            htmlHeight: html.style.height,
            bodyOverflow: body.style.overflow,
            bodyHeight: body.style.height,
            rootHeight: root?.style.height ?? '',
        };

        html.style.overflow = 'auto';
        html.style.height = 'auto';
        body.style.overflow = 'auto';
        body.style.height = 'auto';
        if (root) root.style.height = 'auto';

        return () => {
            html.style.overflow = prev.htmlOverflow;
            html.style.height = prev.htmlHeight;
            body.style.overflow = prev.bodyOverflow;
            body.style.height = prev.bodyHeight;
            if (root) root.style.height = prev.rootHeight;
        };
    }, []);

    /* ── Scroll handler: progress bar + section detection ──────────────── */
    useEffect(() => {
        const onScroll = () => {
            /* Progress bar */
            const scrollY = window.scrollY;
            const totalH = document.documentElement.scrollHeight - window.innerHeight;
            setScrollPct(totalH > 0 ? Math.min(100, (scrollY / totalH) * 100) : 0);

            /* Section detection:
               section i activates when its top edge enters the top 50% of viewport.
               We iterate all blocks and keep the last one whose top is ≤ threshold. */
            const threshold = window.innerHeight * 0.5;
            let next = 0;
            blockRefs.current.forEach((el, i) => {
                if (el && el.getBoundingClientRect().top <= threshold) next = i;
            });

            if (next !== activeSectionRef.current) {
                activeSectionRef.current = next;
                setActiveSection(next);
                rendererRef.current?.setSection(next);
            }
        };

        window.addEventListener('scroll', onScroll, { passive: true });
        onScroll(); // initialise on mount
        return () => window.removeEventListener('scroll', onScroll);
    }, []); // empty deps — only refs used, no stale closures

    /* ── Interior look-around pointer drag ─────────────────────────────── */
    const isInteriorSection = activeSection === 2 || activeSection === 3;

    const onPointerDown = useCallback((e) => {
        if (!isInteriorSection) return;
        setIsDragging(true);
        dragStart.current = { x: e.clientX, y: e.clientY };
    }, [isInteriorSection]);

    const onPointerMove = useCallback((e) => {
        if (!isDragging) return;
        const dx = e.clientX - dragStart.current.x;
        const dy = e.clientY - dragStart.current.y;
        dragStart.current = { x: e.clientX, y: e.clientY };
        rendererRef.current?.applyLookDelta(dx, dy);
    }, [isDragging]);

    const onPointerUp = useCallback(() => setIsDragging(false), []);

    /* ── Helpers ────────────────────────────────────────────────────────── */
    const scrollToSection = (i) =>
        blockRefs.current[i]?.scrollIntoView({ behavior: 'smooth' });

    const bRef = (i) => (el) => { blockRefs.current[i] = el; };

    /* ── Route confirmed ───────────────────────────────────────────────── */
    const handleRouteStart = (ids) => {
        setRoute(ids);
        rendererRef.current?.startRoute(ids, {
            onArriveStop: () => { },
            onRouteComplete: () => { scrollToSection(5); },
        });
        setTimeout(() => scrollToSection(4), 600);
    };

    /* ── Render ────────────────────────────────────────────────────────── */
    return (
        <div className={styles.page}>

            {/* Fixed Three.js canvas (z-index 0) */}
            <canvas
                ref={canvasRef}
                className={`${styles.canvas} ${isInteriorSection && isDragging ? styles.canvasGrab : ''}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerLeave={onPointerUp}
                style={{ pointerEvents: isInteriorSection ? 'auto' : 'none' }}
            />

            {/* CSS3D screen portal — RouteScheduler rendered into the AV centre screen in 3D */}
            {screenPortalTarget && createPortal(
                <div style={{
                    width: '100%', height: '100%',
                    display: 'flex', flexDirection: 'column',
                    padding: '32px',
                    fontFamily: 'Inter, system-ui, sans-serif',
                    color: '#e8eeff',
                    boxSizing: 'border-box',
                    background: 'linear-gradient(160deg, rgba(12,20,60,0.98) 0%, rgba(20,30,80,0.96) 100%)',
                }}>
                    <div style={{ marginBottom: '18px' }}>
                        <div style={{ fontSize: '11px', letterSpacing: '0.15em', color: '#6c8aff', textTransform: 'uppercase', marginBottom: '6px' }}>AV-α7 · Route Planner</div>
                        <div style={{ fontSize: '22px', fontWeight: 700 }}>Build Sarah's day.</div>
                    </div>
                    {route ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginTop: '12px' }}>
                            <div style={{ width: 40, height: 40, borderRadius: '50%', background: '#22c55e', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '20px' }}>✓</div>
                            <div>
                                <div style={{ fontWeight: 600, fontSize: '15px' }}>Route confirmed</div>
                                <div style={{ fontSize: '13px', color: '#8fa3cc' }}>{route.length} stops · Est. {route.length * 12} min</div>
                            </div>
                        </div>
                    ) : (
                        <RouteScheduler locations={CITY_LOCATIONS} onStart={handleRouteStart} />
                    )}
                </div>,
                screenPortalTarget,
            )}

            {/* Loading overlay */}
            {status === 'loading' && (
                <div className={styles.loadOverlay}>
                    <div className={styles.loadSpinner} />
                    <div className={styles.loadMsg}>{loadMsg}</div>
                </div>
            )}

            {/* Error overlay — shown when WebGL is unavailable */}
            {status === 'error' && (
                <div className={styles.loadOverlay}>
                    <div className={styles.errorIcon}>⚠</div>
                    <div className={styles.errorTitle}>3D not available</div>
                    <div className={styles.errorMsg}>
                        WebGL could not be initialised on this device.<br />
                        Try enabling Hardware Acceleration in your browser settings.
                    </div>
                    <a href="/builder" className={styles.errorLink}>Open Story Builder instead →</a>
                </div>
            )}

            {/* Top scroll progress bar */}
            <div className={styles.topBar}>
                <div className={styles.topBarFill} style={{ width: `${scrollPct}%` }} />
            </div>

            {/* Side chapter nav */}
            <nav className={styles.sideNav} aria-label="Chapter navigation">
                {CHAPTERS.map((label, i) => (
                    <button
                        key={i}
                        className={`${styles.navItem} ${i === activeSection ? styles.navActive : ''}`}
                        onClick={() => scrollToSection(i)}
                        title={label}
                        aria-label={`Chapter: ${label}`}
                    >
                        <div className={styles.navDot} />
                        <span className={styles.navLabel}>{label}</span>
                    </button>
                ))}
            </nav>

            {/* ════════════════════════════════════════════════════════
                SCROLLABLE CONTENT — transparent so canvas shows through
            ════════════════════════════════════════════════════════ */}
            <div className={styles.scrollContent}>

                {/* ── Section 0: Hero (300vh) ────────────────────────
                    aerial orbit camera — city rotates behind the card
                ─────────────────────────────────────────────────── */}
                <div
                    ref={bRef(0)}
                    className={styles.scrollBlock}
                    style={{ height: `${SECTION_HEIGHTS[0]}vh` }}
                >
                    <div className={styles.stickySlide}>
                        <div className={`${styles.slideLayout} ${styles.layoutCenter}`}>
                            <div className={`${styles.glassCard} ${styles.heroCard}`}>
                                <ChapterTag n={1} label="The City" />
                                <h1 className={styles.heroTitle}>
                                    Sarah's city.<br />Her ride.
                                </h1>
                                <p className={styles.heroBody}>
                                    A day in the life of an autonomous city — where every need is one ride away.
                                    The AV pod is her home office, her gym, her grocery run, and her school pickup. All in one journey.
                                </p>

                                <div className={styles.cityStats}>
                                    <CityStatItem num="5,000+" label="AV Pods" />
                                    <CityStatItem num="24 / 7" label="Service" />
                                    <CityStatItem num="0 kg" label="CO₂" />
                                    <CityStatItem num="128" label="City services" />
                                </div>

                                <div className={styles.howItWorks}>
                                    <div className={styles.howStep}>
                                        <span className={styles.howNum}>01</span>
                                        <span className={styles.howText}>Pod arrives calibrated to your schedule</span>
                                    </div>
                                    <div className={styles.howStep}>
                                        <span className={styles.howNum}>02</span>
                                        <span className={styles.howText}>Services activate the moment you board</span>
                                    </div>
                                    <div className={styles.howStep}>
                                        <span className={styles.howNum}>03</span>
                                        <span className={styles.howText}>City adapts your route in real time</span>
                                    </div>
                                </div>

                                <button className={styles.scrollHint} onClick={() => scrollToSection(1)}>
                                    ↓ scroll to begin
                                </button>
                                <NodeBadge text="n1 · SCENE_OPEN · aerial orbit" />
                            </div>
                        </div>
                    </div>
                </div>

                {/* ── Section 1: Boarding (280vh) ────────────────────
                    cinematic street-level camera · Sarah walks to AV
                ─────────────────────────────────────────────────── */}
                <div
                    ref={bRef(1)}
                    className={styles.scrollBlock}
                    style={{ height: `${SECTION_HEIGHTS[1]}vh` }}
                >
                    <div className={styles.stickySlide}>
                        <div className={`${styles.slideLayout} ${styles.layoutLeft}`}>
                            <div className={styles.glassCard}>
                                <ChapterTag n={2} label="Sarah Boards" />
                                <h2 className={styles.sectionTitle}>
                                    Her ride arrives<br />right on time.
                                </h2>
                                <p className={styles.sectionBody}>
                                    Every morning, Sarah's pod arrives at 7:42 AM — calibrated to her schedule, her biometrics, and the city's live traffic mesh.
                                </p>
                                <p className={styles.sectionBody}>
                                    The door opens before she reaches it. Seat, temperature, and lighting adjust automatically. Her day begins the moment she steps in.
                                </p>

                                <div className={styles.profileStrip}>
                                    <div className={styles.profileAvatar}>👩</div>
                                    <div>
                                        <div className={styles.profileName}>Sarah Mitchell</div>
                                        <div className={styles.profileRole}>Registered Nurse · RN Candidate</div>
                                        <div className={styles.profileMeta}>Lincoln Health Institute · 12-day streak 🔥</div>
                                    </div>
                                    <div className={styles.activeBadge}>Active</div>
                                </div>

                                <div className={styles.insightRow}>
                                    <span className={styles.insightPill}>⏰ 7:42 AM · On schedule</span>
                                    <span className={styles.insightPill}>🌡 22.4°C · Preferred</span>
                                    <span className={styles.insightPill}>📍 Route optimised · 3 stops</span>
                                    <span className={styles.insightPill}>🔋 Pod charge 98%</span>
                                </div>

                                <div className={styles.avStatus}>
                                    <span className={styles.avLabel}>AV-α7 Pod</span>
                                    <div className={styles.statusPill}>
                                        <span className={styles.statusDot} />
                                        AUTONOMOUS READY
                                    </div>
                                </div>

                                <NodeBadge text="n2 · CHARACTER_MOVE · cinematic" />
                            </div>
                        </div>
                    </div>
                </div>

                {/* ── Section 2: Interior (260vh) ────────────────────
                    interior camera (first-person in pod) · drag to look
                ─────────────────────────────────────────────────── */}
                <div
                    ref={bRef(2)}
                    className={styles.scrollBlock}
                    style={{ height: `${SECTION_HEIGHTS[2]}vh` }}
                >
                    <div className={styles.stickySlide}>
                        <div className={`${styles.slideLayout} ${styles.layoutRight}`}>
                            <div className={styles.glassCard}>
                                <ChapterTag n={3} label="Inside the AV" />
                                <h2 className={styles.sectionTitle}>
                                    One ride.<br />Every need.
                                </h2>
                                <p className={styles.sectionBody}>
                                    Inside AV-α7, Sarah's whole day is at her fingertips. The pod is a mobile command centre —
                                    healthcare, career coaching, groceries, family logistics.
                                </p>

                                <div className={styles.servicesGrid}>
                                    {SERVICES.map((s, i) => (
                                        <div key={i} className={styles.serviceChip}>
                                            <span>{s.icon}</span>
                                            <span>{s.title}</span>
                                        </div>
                                    ))}
                                </div>

                                <ul className={styles.capList}>
                                    <li>✓ Video calls and patient check-ins from your seat</li>
                                    <li>✓ Continue diploma modules between every stop</li>
                                    <li>✓ Grocery pre-order ready at the Smart Pantry</li>
                                    <li>✓ Biometric health monitoring throughout the ride</li>
                                    <li>✓ Family routing adapts when kids finish school</li>
                                </ul>

                                <p className={styles.dragHint}>
                                    ↔ Drag the canvas to look around inside the pod
                                </p>
                                <NodeBadge text="n3 · INTERACTIVE · interior camera" />
                            </div>
                        </div>
                    </div>
                </div>

                {/* ── Section 3: Route Scheduler (400vh) ─────────────
                    interior camera · interactive RouteScheduler
                    Extra height gives the user time to interact
                ─────────────────────────────────────────────────── */}
                <div
                    ref={bRef(3)}
                    className={styles.scrollBlock}
                    style={{ height: `${SECTION_HEIGHTS[3]}vh` }}
                >
                    <div className={styles.stickySlide}>
                        <div className={`${styles.slideLayout} ${styles.layoutFull}`}>
                            <div className={`${styles.glassCard} ${styles.routeCard}`}>
                                <div className={styles.routeHeader}>
                                    <ChapterTag n={4} label="Plan Your Route" />
                                    <h2 className={styles.sectionTitle}>Build Sarah's day.</h2>
                                    <p className={styles.sectionBody}>
                                        Choose destinations, drag to reorder, then launch the journey.
                                        The AV computes the optimal multi-stop path in real time,
                                        accounting for opening hours, family pickups, and live traffic.
                                    </p>
                                    <NodeBadge text="n4 · ZOOM_TO_UI · route-scheduler" />
                                </div>

                                {route ? (
                                    <div className={styles.routeConfirmed}>
                                        <div className={styles.routeCheck}>✓</div>
                                        <div>
                                            <div className={styles.routeConfirmedTitle}>Route confirmed</div>
                                            <div className={styles.routeConfirmedSub}>
                                                {route.length} stops · Est. {route.length * 12} min · Scroll ↓ to follow the journey
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <RouteScheduler
                                        locations={CITY_LOCATIONS}
                                        onStart={handleRouteStart}
                                    />
                                )}
                            </div>
                        </div>
                    </div>
                </div>

                {/* ── Section 4: Journey / Stops (300vh) ─────────────
                    interior-follow camera — AV drives the route
                ─────────────────────────────────────────────────── */}
                <div
                    ref={bRef(4)}
                    className={styles.scrollBlock}
                    style={{ height: `${SECTION_HEIGHTS[4]}vh` }}
                >
                    <div className={styles.stickySlide}>
                        <div className={`${styles.slideLayout} ${styles.layoutLeft}`}>
                            <div className={`${styles.glassCard} ${styles.journeyCard}`}>
                                <ChapterTag n={5} label="En Route" />
                                <h2 className={styles.sectionTitle}>The journey unfolds.</h2>

                                {!route ? (
                                    <p className={styles.emptyHint}>
                                        ↑ Plan your route in Chapter 4 to begin the journey.
                                    </p>
                                ) : (
                                    <div className={styles.timeline}>

                                        <TimelineStop
                                            icon="🏠" color="#5457E5"
                                            title="Departure — Home"
                                            desc="Sarah boards AV-α7. The system calculates an optimised multi-stop route accounting for live traffic, stop durations, and family pick-up timing."
                                            isFirst
                                        />

                                        {route.map((id, idx) => {
                                            const m = STOP_META[id];
                                            if (!m) return null;
                                            return (
                                                <TimelineStop
                                                    key={id}
                                                    icon={m.icon}
                                                    color={m.color}
                                                    index={idx + 1}
                                                    title={m.title}
                                                    desc={m.desc}
                                                    action={m.action}
                                                    onAction={() => setOpenModal(m.action)}
                                                />
                                            );
                                        })}

                                        <TimelineStop
                                            icon="🏁" color="#DC2626"
                                            title="Journey Complete"
                                            desc="Every need handled. Sarah arrives home with groceries loaded, modules progressed, family collected, and meetings done."
                                            isLast
                                        />

                                    </div>
                                )}

                                <NodeBadge text="n5 · INTERACTIVE · interior-follow" />
                            </div>
                        </div>
                    </div>
                </div>

                {/* ── Section 5: End (250vh) ──────────────────────────
                    pull-back camera — city recedes into the distance
                ─────────────────────────────────────────────────── */}
                <div
                    ref={bRef(5)}
                    className={styles.scrollBlock}
                    style={{ height: `${SECTION_HEIGHTS[5]}vh` }}
                >
                    <div className={styles.stickySlide}>
                        <div className={`${styles.slideLayout} ${styles.layoutCenter}`}>
                            <div className={`${styles.glassCard} ${styles.endCard}`}>
                                <ChapterTag n={6} label="Journey Complete" />
                                <h1 className={styles.endTitle}>
                                    Sarah's day,<br />reimagined.
                                </h1>
                                <p className={styles.endSubtitle}>
                                    In a city designed around people, every ride is a life better lived.
                                </p>

                                {route && (
                                    <div className={styles.statsRow}>
                                        <StatItem num={route.length} label="Stops" />
                                        <StatItem num={`${route.length * 12} min`} label="Journey" />
                                        <StatItem num="0 kg" label="CO₂" />
                                        <StatItem num="1" label="Day" />
                                    </div>
                                )}

                                <p className={styles.endTagline}>
                                    Built for people. Powered by data. Designed for life.
                                </p>

                                <div className={styles.endCta}>
                                    <a href="/3d" className={styles.ctaPrimary}>▶ Experience in 3D</a>
                                    <a href="/builder" className={styles.ctaSecondary}>Edit Story →</a>
                                </div>

                                <NodeBadge text="n6 · SCENE_END · pull_back" />
                            </div>
                        </div>
                    </div>
                </div>

            </div>{/* scrollContent */}

            {/* Modals (VideoPanel / LMSPanel) */}
            {openModal && (
                <div
                    className={styles.modalBackdrop}
                    onClick={() => setOpenModal(null)}
                    role="dialog"
                    aria-modal="true"
                >
                    <div className={styles.modalWrap} onClick={e => e.stopPropagation()}>
                        {openModal === 'video-conferencing' && <VideoPanel onClose={() => setOpenModal(null)} />}
                        {openModal === 'job-coaching' && <LMSPanel onClose={() => setOpenModal(null)} />}
                    </div>
                </div>
            )}

        </div>
    );
}

/* ── Small reusable components ────────────────────────────────────────── */

function ChapterTag({ n, label }) {
    return (
        <div className={styles.chapterTag}>
            Chapter {n} · {label}
        </div>
    );
}

function NodeBadge({ text }) {
    return <div className={styles.nodeBadge}>{text}</div>;
}

function CityStatItem({ num, label }) {
    return (
        <div className={styles.cityStat}>
            <span className={styles.cityStatNum}>{num}</span>
            <span className={styles.cityStatLabel}>{label}</span>
        </div>
    );
}

function StatItem({ num, label }) {
    return (
        <div className={styles.statItem}>
            <div className={styles.statNum}>{num}</div>
            <div className={styles.statLabel}>{label}</div>
        </div>
    );
}

function TimelineStop({ icon, color, title, desc, index, action, onAction, isFirst, isLast }) {
    return (
        <div className={styles.timelineItem}>
            <div className={styles.timelineLeft}>
                <div className={styles.timelineNode} style={{ background: color }}>{icon}</div>
                {!isLast && <div className={styles.timelineTrack} />}
            </div>
            <div className={styles.timelineBody}>
                {index != null && <div className={styles.stopIndex}>Stop {index}</div>}
                <div className={styles.stopTitle}>{title}</div>
                <div className={styles.stopDesc}>{desc}</div>
                {action && (
                    <button
                        className={styles.stopBtn}
                        style={{ '--btn-color': color }}
                        onClick={onAction}
                    >
                        {action === 'job-coaching' && '📚 Open Learning Module'}
                        {action === 'video-conferencing' && '📹 Join Video Call'}
                    </button>
                )}
            </div>
        </div>
    );
}

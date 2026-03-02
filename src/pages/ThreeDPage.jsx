/**
 * ThreeDPage — full-screen cinematic 3D story playback.
 *
 * Layout:
 *   <canvas />         — Three.js (full viewport, always rendering)
 *   <div overlays />   — React HTML layered on top
 *     • Loading screen
 *     • Start splash
 *     • Node label pill / driving HUD
 *     • Story text overlays
 *     • Branch choice panel
 *     • Route Scheduler fullscreen overlay (ZOOM_TO_UI)
 *     • Arrival popup (per stop)
 *     • Stop UI overlays: VideoPanel / LMSPanel
 *     • End screen
 *   <div fade />       — black plane for fade transitions
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { StoryRenderer3D } from '../renderer3d/StoryRenderer3D.js';
import RouteScheduler      from '../ui/RouteScheduler.jsx';
import VideoPanel          from '../ui/VideoPanel.jsx';
import LMSPanel            from '../ui/LMSPanel.jsx';
import styles              from './ThreeDPage.module.css';

/* Stop-action → fullscreen panel mapping */
const STOP_ACTION_UI = {
    'video-conferencing': { panel: 'video-conferencing', label: 'Join Video Call', icon: '📹' },
    'job-coaching':       { panel: 'job-coaching',       label: 'Job Coaching',    icon: '📚' },
    'wellness':           { panel: 'job-coaching',       label: 'Wellness Module', icon: '🏋️' },
};

export function ThreeDPage() {
    const canvasRef = useRef(null);
    const renRef    = useRef(null);  // StoryRenderer3D instance

    /* ── Page state ──────────────────────────────────────────────────── */
    const [status,       setStatus]       = useState('loading'); // loading|ready|playing|ended
    const [loadMsg,      setLoadMsg]      = useState('Initialising…');
    const [loadError,    setLoadError]    = useState(null);     // null | 'webgl' | 'generic'
    const [currentNode,  setCurrentNode]  = useState(null);
    const [overlays,     setOverlays]     = useState([]);
    const [branches,     setBranches]     = useState(null);
    const [uiPanel,      setUiPanel]      = useState(null);  // route-scheduler detail | null
    const [fade,         setFade]         = useState('');    // '' | 'in' | 'out'
    const [driving,      setDriving]      = useState(false); // AV is moving between stops
    const [arrivalPopup, setArrivalPopup] = useState(null);  // { locationId, name, emoji, stopAction }
    const [stopUi,       setStopUi]       = useState(null);  // 'video-conferencing'|'job-coaching'|null
    const [hudToast,     setHudToast]     = useState(null);  // brief HUD panel feedback label
    const [hudZooming,   setHudZooming]   = useState(false); // camera zooming toward HUD panel

    /* ── Auto-dismiss popup for school (pickup-kids) stops ───────────── */
    useEffect(() => {
        if (arrivalPopup?.stopAction === 'pickup-kids') {
            const t = setTimeout(() => {
                setArrivalPopup(null);
                setDriving(true);
            }, 3500);
            return () => clearTimeout(t);
        }
    }, [arrivalPopup]);

    /* ── Fade helper ─────────────────────────────────────────────────── */
    const triggerFade = useCallback((direction, durationMs = 500) => {
        setFade(direction);
        setTimeout(() => setFade(''), durationMs + 50);
    }, []);

    /* ── Boot renderer ───────────────────────────────────────────────── */
    useEffect(() => {
        let renderer = null;
        /* Guard against React StrictMode double-invoke (dev only).
           If the cleanup has already run before boot resolves, do nothing. */
        let cancelled = false;

        async function boot() {
            const story = await fetch('/stories/sarah.story.json').then(r => r.json());
            if (cancelled) return;   // StrictMode unmounted us before fetch completed

            renderer = new StoryRenderer3D(canvasRef.current, {
                onLoading:      msg  => setLoadMsg(msg),
                onReady:        ()   => setStatus('ready'),

                onNodeChange:   node => {
                    setCurrentNode(node);
                    setBranches(null);
                },

                onOverlay: overlay => {
                    const id = Date.now() + Math.random();
                    setOverlays(prev => [...prev, { ...overlay, _id: id }]);
                },

                onOverlayHide: () => {
                    setOverlays(prev => prev.slice(1));
                },

                onBranches:   brs => setBranches(brs),
                onBranchHide: ()  => setBranches(null),

                onUIOpen:  detail => setUiPanel(detail),
                onUIClose: ()     => setUiPanel(null),

                onTransitionIn:  type => { if (type === 'fade' || type === 'dissolve') triggerFade('in');  },
                onTransitionOut: type => { if (type === 'fade' || type === 'dissolve') triggerFade('out'); },

                /**
                 * Sarah has reached the AV door — her mesh is already hidden.
                 * Sequence: fade to black (500ms) → snap to interior → fade in (500ms).
                 */
                onBoardingComplete: () => {
                    setFade('out');
                    setTimeout(() => {
                        renRef.current?.enterInteriorMode();
                        setFade('in');
                        setTimeout(() => setFade(''), 600);
                    }, 500);
                },

                onStoryEnd: () => setStatus('ended'),

                /* ── Route / stop callbacks ─────────────────────────── */
                onArriveStop: ({ locationId, location }) => {
                    setDriving(false);
                    setArrivalPopup({
                        locationId,
                        name:       location?.name       ?? locationId,
                        emoji:      location?.emoji      ?? '📍',
                        stopAction: location?.stopAction ?? null,
                    });
                },

                onDepartStop: () => { /* fired once at route start; no-op here */ },

                onRouteComplete: () => {
                    setDriving(false);
                    setArrivalPopup(null);
                    setStopUi(null);
                },
            });

            await renderer.init(story);
            renRef.current = renderer;
        }

        boot().catch(err => {
            console.error('[ThreeDPage] Boot failed:', err);
            if (err.code === 'WEBGL_UNAVAILABLE' || err.message?.toLowerCase().includes('webgl')) {
                setLoadError('webgl');
                setLoadMsg('WebGL not available');
            } else {
                setLoadError('generic');
                setLoadMsg('Failed to load — check console');
            }
        });

        return () => {
            cancelled = true;
            renderer?.dispose();
            renRef.current = null;
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    /* ── Controls ────────────────────────────────────────────────────── */
    const handleStart  = useCallback(() => { renRef.current?.start(); setStatus('playing'); }, []);
    const handleNext   = useCallback(() => renRef.current?.advance(), []);
    const handleBranch = useCallback(id => renRef.current?.chooseBranch(id), []);

    /**
     * "Start Ride" — zoom camera toward the front HUD panel, then open the route
     * scheduler.  The camera lerp fires onDone() once settled; that advances the
     * engine from n3 → n4 (ZOOM_TO_UI) which triggers onUIOpen → scheduler shows.
     */
    const handleStartRide = useCallback(() => {
        setHudZooming(true);
        renRef.current?.zoomToRideHUD(() => {
            setHudZooming(false);
            renRef.current?.onUIComplete();   // engine → n4 → onUIOpen fires
        });
    }, []);

    /* ── Interior look-around (pointer drag on canvas) ───────────────── */
    const pointerDown = useRef(false);
    const lastPointer = useRef({ x: 0, y: 0 });
    const hasDragged  = useRef(false);

    const handlePointerDown = useCallback((e) => {
        if (currentNode?.id !== 'n3-screen') return;
        pointerDown.current = true;
        hasDragged.current  = false;
        lastPointer.current = { x: e.clientX, y: e.clientY };
    }, [currentNode]);

    const handlePointerMove = useCallback((e) => {
        if (!pointerDown.current) return;
        const dx = e.clientX - lastPointer.current.x;
        const dy = e.clientY - lastPointer.current.y;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) hasDragged.current = true;
        lastPointer.current = { x: e.clientX, y: e.clientY };
        renRef.current?.applyLookDelta(dx, dy);
    }, []);

    const handlePointerUp = useCallback((e) => {
        /* If pointer never moved significantly — treat as a click, hit-test HUD panels */
        if (!hasDragged.current && pointerDown.current && currentNode?.id === 'n3-screen') {
            const hit = renRef.current?.hitTest(e.clientX, e.clientY);
            if (hit === 'avHUD-ride') {
                /* Front display: Start Ride — same flow as the HTML button */
                handleStartRide();
            } else if (hit) {
                const HUD_LABELS = {
                    'avHUD-nav':     '🗺  Navigation',
                    'avHUD-status':  '📡  System Status',
                    'avHUD-ambient': '✨  Ambient Mode',
                };
                setHudToast(HUD_LABELS[hit] ?? hit);
                setTimeout(() => setHudToast(null), 2200);
            }
        }
        pointerDown.current = false;
    }, [currentNode, handleStartRide]);

    /** Close route-scheduler without starting (back button). */
    const handleUIDone = useCallback(() => {
        setUiPanel(null);
        renRef.current?.onUIComplete();
    }, []);

    /** Route scheduler submitted — start driving. */
    const handleRouteStart = useCallback((locationIds) => {
        setUiPanel(null);
        setDriving(true);
        renRef.current?.startRoute(locationIds);
        renRef.current?.onUIComplete();  // n4 → n5
    }, []);

    /** User dismisses arrival popup and wants to continue the journey. */
    const handleContinueJourney = useCallback(() => {
        setArrivalPopup(null);
        setDriving(true);
        renRef.current?.resumeFromStop();
    }, []);

    /** User taps a stop-action button (video call / coaching). */
    const handleOpenStopUi = useCallback((component) => {
        setArrivalPopup(null);
        setStopUi(component);
        renRef.current?.zoomToScreenById(
            component === 'video-conferencing' ? 'screen-video' : 'screen-jobs'
        );
    }, []);

    /** Close the fullscreen stop UI and resume driving. */
    const handleStopUiClose = useCallback(() => {
        setStopUi(null);
        setDriving(true);
        renRef.current?.resumeFromStop();
    }, []);

    /* Derived */
    const actionUi        = arrivalPopup ? STOP_ACTION_UI[arrivalPopup.stopAction] : null;
    const isSchoolStop    = arrivalPopup?.stopAction === 'pickup-kids';
    const isInteriorNode  = currentNode?.id === 'n3-screen';
    const showHudLabel    = !driving && !stopUi && !arrivalPopup && !isInteriorNode && currentNode;
    /* Car HUD visible while inside AV, before ride starts, and not zooming */
    const showCarHud      = isInteriorNode && !hudZooming && !uiPanel;

    /* ─────────────────────────────────────────────────────────────────
       Render
    ───────────────────────────────────────────────────────────────── */
    return (
        <div className={styles.page}>

            {/* Three.js canvas — always rendering in background */}
            <canvas
                ref={canvasRef}
                className={`${styles.canvas} ${isInteriorNode ? styles.canvasGrab : ''}`}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
            />

            {/* Fade-to-black overlay */}
            {fade && <div className={`${styles.fade} ${styles[`fade-${fade}`]}`} />}

            {/* ── Loading / Error ── */}
            {status === 'loading' && (
                <div className={styles.loadScreen}>
                    {loadError === 'webgl' ? (
                        <>
                            <span className={styles.loadErrorIcon}>⚠</span>
                            <span className={styles.loadErrorTitle}>WebGL Unavailable</span>
                            <span className={styles.loadErrorMsg}>
                                Open this page in Chrome or Firefox with hardware
                                acceleration enabled (not a sandboxed / remote viewer).
                            </span>
                            <a className={styles.loadErrorLink} href="/builder">← Builder</a>
                        </>
                    ) : loadError === 'generic' ? (
                        <>
                            <span className={styles.loadErrorIcon}>✕</span>
                            <span className={styles.loadErrorTitle}>Load Failed</span>
                            <span className={styles.loadErrorMsg}>{loadMsg}</span>
                            <a className={styles.loadErrorLink} href="/builder">← Builder</a>
                        </>
                    ) : (
                        <>
                            <span className={styles.loadDot} />
                            <span className={styles.loadMsg}>{loadMsg}</span>
                        </>
                    )}
                </div>
            )}

            {/* ── Start splash ── */}
            {status === 'ready' && (
                <div className={styles.startScreen}>
                    <div className={styles.startEyebrow}>Story</div>
                    <div className={styles.startTitle}>A Day with Sarah</div>
                    <div className={styles.startSub}>An autonomous vehicle journey through the city</div>
                    <button className={styles.startBtn} onClick={handleStart}>
                        Begin  ▶
                    </button>
                </div>
            )}

            {/* ── Playing HUD ── */}
            {status === 'playing' && (
                <>
                    {/* Node label pill — top centre (hidden while driving or stop UI open) */}
                    {showHudLabel && (
                        <div className={styles.nodeLabel} key={currentNode.id}>
                            <span className={styles.nodeLabelText}>{currentNode.label}</span>
                        </div>
                    )}

                    {/* Driving indicator — subtle pill while AV is moving */}
                    {driving && !arrivalPopup && !stopUi && (
                        <div className={styles.drivingHud}>
                            <span className={styles.drivingDot} />
                            <span className={styles.drivingLabel}>En route</span>
                        </div>
                    )}

                    {/* Story text overlays */}
                    {overlays.length > 0 && !stopUi && (
                        <div className={styles.overlayArea}>
                            {overlays.map(ov => (
                                <div key={ov._id} className={styles.overlayBubble}>{ov.text}</div>
                            ))}
                        </div>
                    )}

                    {/* Branch choices */}
                    {branches && !uiPanel && !stopUi && (
                        <div className={styles.branchPanel}>
                            <div className={styles.branchHint}>Choose a path</div>
                            <div className={styles.branchList}>
                                {branches.map(b => (
                                    <button
                                        key={b.id}
                                        className={styles.branchBtn}
                                        onClick={() => handleBranch(b.id)}
                                    >
                                        <span className={styles.branchArrow}>→</span>
                                        {b.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Car interface HUD — bottom panel shown in interior view */}
                    {showCarHud && (
                        <div className={styles.carHud}>
                            {/* Accent glow strip at top */}
                            <div className={styles.carHudGlow} />

                            {/* Telemetry status row */}
                            <div className={styles.carHudStatus}>
                                <span className={styles.carHudStatusReady}>
                                    <span className={styles.carHudDot} />
                                    SYSTEM NOMINAL
                                </span>
                                <span className={styles.carHudSep} />
                                <span className={styles.carHudStatusItem}>🔋&nbsp;87%</span>
                                <span className={styles.carHudSep} />
                                <span className={styles.carHudStatusItem}>📍&nbsp;PARKED · HOME</span>
                                <span className={styles.carHudSep} />
                                <span className={styles.carHudStatusItem}>AV‑α7</span>
                            </div>

                            {/* Main action area */}
                            <div className={styles.carHudAction}>
                                <div className={styles.carHudMode}>AUTONOMOUS MODE READY</div>
                                <button
                                    className={styles.carHudStartBtn}
                                    onClick={handleStartRide}
                                >
                                    <span className={styles.carHudBtnIcon}>▶</span>
                                    START RIDE
                                </button>
                                <div className={styles.carHudHint}>
                                    drag to look around&nbsp;·&nbsp;tap display or button to begin
                                </div>
                            </div>
                        </div>
                    )}

                    {/* HUD panel tap feedback — brief centred toast for non-ride panels */}
                    {hudToast && (
                        <div className={styles.hudToast}>{hudToast}</div>
                    )}

                    {/* Skip / Next — hidden while driving, popup, stop UI, or interior overlay */}
                    {!branches && !uiPanel && !arrivalPopup && !driving && !stopUi && !isInteriorNode && currentNode && (
                        <button
                            className={currentNode.duration ? styles.skipBtn : styles.nextBtn}
                            onClick={handleNext}
                        >
                            {currentNode.duration ? 'Skip →' : 'Next →'}
                        </button>
                    )}
                </>
            )}

            {/* ── Route Scheduler fullscreen overlay ── */}
            {uiPanel?.uiComponent === 'route-scheduler' && (
                <div className={styles.uiOverlay}>
                    <div className={styles.routeSchedulerWrap}>
                        <RouteScheduler
                            locations={uiPanel.locations ?? []}
                            onStart={handleRouteStart}
                            onClose={handleUIDone}
                        />
                    </div>
                </div>
            )}

            {/* ── Stop UI: Video Conferencing ── */}
            {stopUi === 'video-conferencing' && (
                <div className={styles.stopUiOverlay}>
                    <VideoPanel onClose={handleStopUiClose} />
                </div>
            )}

            {/* ── Stop UI: Job Coaching / LMS ── */}
            {stopUi === 'job-coaching' && (
                <div className={styles.stopUiOverlay}>
                    <LMSPanel onClose={handleStopUiClose} />
                </div>
            )}

            {/* ── Arrival popup ── */}
            {arrivalPopup && !stopUi && (
                <div className={styles.arrivalOverlay}>
                    <div className={styles.arrivalCard}>
                        <div className={styles.arrivalEmoji}>{arrivalPopup.emoji}</div>
                        <div className={styles.arrivalTag}>Arrived</div>
                        <div className={styles.arrivalName}>{arrivalPopup.name}</div>

                        {isSchoolStop ? (
                            <p className={styles.arrivalNote}>Kids are boarding…&nbsp;🏃</p>
                        ) : (
                            <div className={styles.arrivalActions}>
                                {actionUi && (
                                    <button
                                        className={styles.arrivalCta}
                                        onClick={() => handleOpenStopUi(actionUi.panel)}
                                    >
                                        {actionUi.icon}&nbsp;{actionUi.label}
                                    </button>
                                )}
                                <button
                                    className={styles.arrivalContinue}
                                    onClick={handleContinueJourney}
                                >
                                    Continue Journey →
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* ── End screen ── */}
            {status === 'ended' && (
                <div className={styles.endScreen}>
                    <div className={styles.endTitle}>The End</div>
                    <div className={styles.endSub}>Sarah's story is complete.</div>
                    <div className={styles.endLinks}>
                        <a href="/builder" className={styles.endLink}>← Story Builder</a>
                        <a href="/web"     className={styles.endLink}>Web Version →</a>
                    </div>
                </div>
            )}
        </div>
    );
}

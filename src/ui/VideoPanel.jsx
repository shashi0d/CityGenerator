/**
 * VideoPanel — mock video-conferencing UI shown on the AV screen.
 * Rendered fullscreen over the 3D scene (canvas still renders in bg).
 */

import React, { useState, useEffect } from 'react';
import styles from './VideoPanel.module.css';

const PARTICIPANTS = [
    { id: 'sarah',   name: 'Sarah Mitchell',  initials: 'SM', color: '#5457E5', self: true  },
    { id: 'nurse1',  name: 'Dr. Chen Wei',    initials: 'CW', color: '#0E9FA6', self: false },
    { id: 'nurse2',  name: 'Lisa Torres',     initials: 'LT', color: '#7C3AED', self: false },
    { id: 'admin',   name: 'Pantry Admin',    initials: 'PA', color: '#D97706', self: false },
];

export default function VideoPanel({ onClose }) {
    const [muted,       setMuted]       = useState(false);
    const [camOff,      setCamOff]      = useState(false);
    const [elapsed,     setElapsed]     = useState(0);
    const [activeSpeaker, setActiveSpeaker] = useState('nurse1');

    /* Tick call timer */
    useEffect(() => {
        const id = setInterval(() => setElapsed(s => s + 1), 1000);
        return () => clearInterval(id);
    }, []);

    /* Randomly cycle active speaker */
    useEffect(() => {
        const others = PARTICIPANTS.filter(p => !p.self).map(p => p.id);
        const id = setInterval(() => {
            setActiveSpeaker(others[Math.floor(Math.random() * others.length)]);
        }, 3500);
        return () => clearInterval(id);
    }, []);

    const fmt = s => `${String(Math.floor(s / 60)).padStart(2,'0')}:${String(s % 60).padStart(2,'0')}`;

    return (
        <div className={styles.panel}>
            {/* Header bar */}
            <div className={styles.header}>
                <div className={styles.headerLeft}>
                    <span className={styles.recDot} />
                    <span className={styles.callLabel}>Team Sync — Smart Pantry</span>
                </div>
                <span className={styles.timer}>{fmt(elapsed)}</span>
                <div className={styles.headerRight}>
                    <span className={styles.participants}>👥 {PARTICIPANTS.length}</span>
                </div>
            </div>

            {/* Video grid */}
            <div className={styles.grid}>
                {/* Featured speaker (large) */}
                <div className={styles.featured}>
                    <TileContent
                        p={PARTICIPANTS.find(p => p.id === activeSpeaker) ?? PARTICIPANTS[1]}
                        speaking
                        large
                    />
                </div>

                {/* Sidebar tiles */}
                <div className={styles.sidebar}>
                    {PARTICIPANTS.map(p => (
                        <TileContent
                            key={p.id}
                            p={p}
                            speaking={p.id === activeSpeaker}
                            muted={p.self && muted}
                            camOff={p.self && camOff}
                        />
                    ))}
                </div>
            </div>

            {/* Control bar */}
            <div className={styles.controls}>
                <button
                    className={`${styles.ctrl} ${muted ? styles.ctrlOff : ''}`}
                    onClick={() => setMuted(m => !m)}
                    title={muted ? 'Unmute' : 'Mute'}
                >
                    {muted ? '🔇' : '🎤'}
                    <span>{muted ? 'Unmute' : 'Mute'}</span>
                </button>

                <button
                    className={`${styles.ctrl} ${camOff ? styles.ctrlOff : ''}`}
                    onClick={() => setCamOff(c => !c)}
                    title={camOff ? 'Start Video' : 'Stop Video'}
                >
                    {camOff ? '📵' : '📹'}
                    <span>{camOff ? 'Start Video' : 'Stop Video'}</span>
                </button>

                <button className={styles.ctrl} title="Share Screen">
                    🖥️
                    <span>Share</span>
                </button>

                <button className={styles.ctrl} title="Chat">
                    💬
                    <span>Chat</span>
                </button>

                <button className={`${styles.ctrl} ${styles.endCall}`} onClick={onClose} title="End Call">
                    📴
                    <span>End Call</span>
                </button>
            </div>
        </div>
    );
}

/* ── Individual video tile ───────────────────────────────────────────── */
function TileContent({ p, speaking, muted, camOff, large }) {
    return (
        <div className={`${styles.tile} ${speaking ? styles.tileSpeaking : ''} ${large ? styles.tileLarge : ''}`}>
            {camOff ? (
                <div className={styles.tileOff}>
                    <span className={styles.tileInitials} style={{ background: p.color }}>{p.initials}</span>
                    <span className={styles.tileOffLabel}>Camera off</span>
                </div>
            ) : (
                <div className={styles.tileAvatar} style={{ background: `${p.color}22` }}>
                    <span className={styles.tileInitials} style={{ background: p.color }}>{p.initials}</span>
                </div>
            )}
            <div className={styles.tileName}>
                {muted && <span className={styles.tileMute}>🔇</span>}
                {p.name}
                {p.self && <span className={styles.selfTag}> (You)</span>}
            </div>
            {speaking && <div className={styles.speakingIndicator} />}
        </div>
    );
}

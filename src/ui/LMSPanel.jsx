/**
 * LMSPanel — Nursing Learning Management System
 * Shown fullscreen (3D scene still renders in background) when Sarah
 * selects "Job Coaching" at a stop.
 */

import React, { useState } from 'react';
import styles from './LMSPanel.module.css';

const MODULES = [
    {
        id: 'm1',
        title: 'Fundamentals of Patient Care',
        duration: '45 min',
        progress: 100,
        badge: 'Completed',
        lessons: ['Patient Assessment', 'Vital Signs', 'Safety Protocols'],
    },
    {
        id: 'm2',
        title: 'Medication Administration',
        duration: '60 min',
        progress: 68,
        badge: 'In Progress',
        lessons: ['Dosage Calculation', 'Routes of Administration', 'Drug Interactions', 'Documentation'],
    },
    {
        id: 'm3',
        title: 'Clinical Procedures',
        duration: '90 min',
        progress: 20,
        badge: 'Started',
        lessons: ['IV Insertion', 'Wound Care', 'Catheterisation', 'Blood Draw', 'Sterile Technique'],
    },
    {
        id: 'm4',
        title: 'Palliative & End-of-Life Care',
        duration: '75 min',
        progress: 0,
        badge: 'Locked',
        locked: true,
        lessons: [],
    },
];

const SARAH = {
    name: 'Sarah Mitchell',
    role: 'Registered Nurse (RN) — Candidate',
    avatar: '👩‍⚕️',
    enrolled: 'Diploma of Nursing — Lincoln Health Institute',
    streak: 12,
    totalProgress: 47,
};

export default function LMSPanel({ onClose }) {
    const [activeModule, setActiveModule] = useState(null);
    const [lessonDone,   setLessonDone]   = useState(false);

    if (activeModule) {
        return (
            <LessonView
                module={activeModule}
                done={lessonDone}
                onMark={() => setLessonDone(true)}
                onBack={() => { setActiveModule(null); setLessonDone(false); }}
                onClose={onClose}
            />
        );
    }

    return (
        <div className={styles.panel}>
            {/* Header */}
            <div className={styles.header}>
                <div className={styles.headerLeft}>
                    <span className={styles.logo}>◈ LINCOLN LMS</span>
                    <span className={styles.tag}>Nursing Programme</span>
                </div>
                <button className={styles.closeBtn} onClick={onClose}>✕</button>
            </div>

            {/* Profile strip */}
            <div className={styles.profile}>
                <span className={styles.profileAvatar}>{SARAH.avatar}</span>
                <div className={styles.profileInfo}>
                    <div className={styles.profileName}>{SARAH.name}</div>
                    <div className={styles.profileRole}>{SARAH.role}</div>
                    <div className={styles.profileEnrolled}>{SARAH.enrolled}</div>
                </div>
                <div className={styles.profileStats}>
                    <div className={styles.stat}>
                        <span className={styles.statNum}>{SARAH.streak}</span>
                        <span className={styles.statLabel}>Day Streak</span>
                    </div>
                    <div className={styles.stat}>
                        <span className={styles.statNum}>{SARAH.totalProgress}%</span>
                        <span className={styles.statLabel}>Complete</span>
                    </div>
                </div>
            </div>

            {/* Overall progress bar */}
            <div className={styles.overallBar}>
                <div className={styles.overallFill} style={{ width: `${SARAH.totalProgress}%` }} />
            </div>

            {/* Module list */}
            <div className={styles.moduleList}>
                {MODULES.map(mod => (
                    <button
                        key={mod.id}
                        className={`${styles.moduleCard} ${mod.locked ? styles.locked : ''}`}
                        onClick={() => !mod.locked && setActiveModule(mod)}
                        disabled={mod.locked}
                    >
                        <div className={styles.moduleTop}>
                            <span className={styles.moduleTitle}>{mod.title}</span>
                            <span className={`${styles.moduleBadge} ${styles[`badge-${mod.progress === 100 ? 'done' : mod.progress > 0 ? 'active' : 'new'}`]}`}>
                                {mod.badge}
                            </span>
                        </div>
                        <div className={styles.moduleMeta}>
                            <span>⏱ {mod.duration}</span>
                            <span>📚 {mod.lessons.length} lessons</span>
                        </div>
                        {!mod.locked && (
                            <div className={styles.moduleBar}>
                                <div className={styles.moduleBarFill} style={{ width: `${mod.progress}%` }} />
                            </div>
                        )}
                        {mod.locked && <div className={styles.lockIcon}>🔒 Complete previous module to unlock</div>}
                    </button>
                ))}
            </div>
        </div>
    );
}

/* ── Active lesson view ──────────────────────────────────────────────── */

function LessonView({ module, done, onMark, onBack, onClose }) {
    const [activeLesson, setActiveLesson] = useState(0);

    return (
        <div className={styles.panel}>
            <div className={styles.header}>
                <button className={styles.backBtn} onClick={onBack}>← Back</button>
                <span className={styles.lessonTitle}>{module.title}</span>
                <button className={styles.closeBtn} onClick={onClose}>✕</button>
            </div>

            <div className={styles.lessonBody}>
                <div className={styles.lessonNav}>
                    {module.lessons.map((l, i) => (
                        <button
                            key={i}
                            className={`${styles.lessonBtn} ${i === activeLesson ? styles.lessonActive : ''}`}
                            onClick={() => setActiveLesson(i)}
                        >
                            <span className={styles.lessonNum}>{i + 1}</span>
                            {l}
                        </button>
                    ))}
                </div>

                <div className={styles.lessonContent}>
                    <div className={styles.lessonHero}>
                        <span className={styles.lessonIcon}>📋</span>
                        <h3 className={styles.lessonName}>{module.lessons[activeLesson]}</h3>
                        <p className={styles.lessonDesc}>
                            {getLessonDesc(module.id, activeLesson)}
                        </p>
                    </div>

                    <div className={styles.lessonActions}>
                        {activeLesson < module.lessons.length - 1 ? (
                            <button className={styles.nextLessonBtn} onClick={() => setActiveLesson(i => i + 1)}>
                                Next Lesson →
                            </button>
                        ) : (
                            <button
                                className={`${styles.completeBtn} ${done ? styles.completeDone : ''}`}
                                onClick={onMark}
                                disabled={done}
                            >
                                {done ? '✓ Module Marked Complete' : 'Mark Module Complete ✓'}
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

function getLessonDesc(moduleId, lessonIdx) {
    const descs = {
        m1: [
            'Learn systematic patient assessment techniques including head-to-toe evaluation and ABCDE approach.',
            'Master accurate measurement of blood pressure, heart rate, respiratory rate, temperature and SpO2.',
            'Understand and apply fall prevention, infection control, and medication safety protocols.',
        ],
        m2: [
            'Apply dimensional analysis and ratio-proportion methods to calculate safe drug dosages.',
            'Understand oral, sublingual, topical, IV, IM, and subcutaneous administration techniques.',
            'Identify common drug interactions, contraindications, and adverse reactions.',
            'Complete medication administration records accurately in clinical and digital systems.',
        ],
        m3: [
            'Practice venepuncture and peripheral IV cannulation with correct site selection.',
            'Apply evidence-based wound assessment and dressing change procedures.',
            'Perform urinary catheterisation using aseptic technique for male and female patients.',
            'Collect venous blood samples correctly using vacutainer systems.',
            'Maintain sterile fields and prevent contamination during clinical procedures.',
        ],
    };
    return descs[moduleId]?.[lessonIdx] ?? 'Interactive lesson content. Review and complete to progress.';
}

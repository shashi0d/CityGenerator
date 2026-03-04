import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { DesignSystemPage } from './pages/DesignSystemPage.jsx';
import { BuilderPage }      from './pages/BuilderPage.jsx';
import { ThreeDPage }       from './pages/ThreeDPage.jsx';
import { WebPage }          from './pages/WebPage.jsx';
import { ExplorePage }      from './pages/ExplorePage.jsx';

/**
 * App — top-level router
 *
 * /design  → Design system preview
 * /builder → Story Builder
 * /3d      → Cinematic Three.js renderer
 * /web     → Scroll renderer (Task 4 — coming soon)
 * /explore → Free-roam city sandbox (orbit camera + drive a car)
 * /        → redirect to /builder
 */
export default function App() {
    return (
        <BrowserRouter>
            <Routes>
                <Route path="/design"  element={<DesignSystemPage />} />
                <Route path="/builder" element={<BuilderPage />} />
                <Route path="/3d"      element={<ThreeDPage />} />
                <Route path="/web"     element={<WebPage />} />
                <Route path="/explore" element={<ExplorePage />} />
                <Route path="/"        element={<Navigate to="/builder" replace />} />
            </Routes>
        </BrowserRouter>
    );
}

function Placeholder({ label, icon }) {
    return (
        <div style={{
            height: '100vh', display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center',
            background: 'var(--color-bg)', color: 'var(--color-text-secondary)',
            fontFamily: 'var(--font-sans)', gap: 12,
        }}>
            <span style={{ fontSize: 40 }}>{icon}</span>
            <span style={{ fontSize: 14, letterSpacing: '0.1em', textTransform: 'uppercase' }}>{label}</span>
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Coming soon</span>
        </div>
    );
}

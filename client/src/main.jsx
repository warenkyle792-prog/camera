import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './lib/auth.jsx';
import './index.css';

/**
 * A render error must never leave an empty page. React unmounts the whole
 * tree when a component throws, so without this boundary the user sees a
 * blank screen and the reason only exists in the console.
 */
class BootBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    const message = (error && error.message) || String(error);
    if (window.__radaBoot) window.__radaBoot.error = message;
    // eslint-disable-next-line no-console
    console.error('[rada] render failed:', error, info);
  }

  render() {
    if (this.state.error) {
      const message = (this.state.error && this.state.error.message) || String(this.state.error);
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#05070b',
            color: '#fff',
            fontFamily: 'Inter, system-ui, sans-serif',
            padding: 24,
            textAlign: 'center',
          }}
        >
          <div style={{ maxWidth: 560 }}>
            <div style={{ fontSize: 11, letterSpacing: '.24em', textTransform: 'uppercase', color: '#94a3b8' }}>
              RADA
            </div>
            <h1 style={{ fontSize: 22, fontWeight: 600, margin: '12px 0 8px' }}>The application could not start</h1>
            <p style={{ fontSize: 14, lineHeight: 1.6, color: '#cbd5e1', margin: '0 0 14px' }}>{message}</p>
            <p style={{ fontSize: 13, lineHeight: 1.6, color: '#94a3b8', margin: 0 }}>
              Open the browser console (F12 → Console) for the full stack trace, then reload.
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <BootBoundary>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </BootBoundary>
  </React.StrictMode>
);

// Tell the inline watchdog in index.html that React took over, so it does not
// paint its diagnostic over a working page.
window.__radaBoot = window.__radaBoot || { error: null, mounted: false };
requestAnimationFrame(() => {
  window.__radaBoot.mounted = true;
});

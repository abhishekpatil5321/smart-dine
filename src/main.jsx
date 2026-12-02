import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles/global.css';

class AppErrorBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('SMART DINE render error:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#f8f3e9', color: '#292524', fontFamily: 'Arial, sans-serif' }}>
        <section style={{ width: 'min(100%, 520px)', padding: 32, border: '1px solid #e9e1d5', borderRadius: 20, background: '#fffdf9', boxShadow: '0 20px 60px #3c2a1512' }}>
          <strong style={{ color: '#d65b08', letterSpacing: 1 }}>SMART DINE</strong>
          <h1 style={{ margin: '14px 0 8px', fontSize: 28 }}>This page hit a loading error</h1>
          <p style={{ color: '#82796e', fontSize: 14, lineHeight: 1.6 }}>Reload the page to try again. Your order has not been sent.</p>
          {import.meta.env.DEV && <pre style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', padding: 12, borderRadius: 8, background: '#f7eee3', color: '#7d3226', fontSize: 12 }}>{this.state.error.message}</pre>}
          <button onClick={() => window.location.reload()} style={{ marginTop: 8, border: 0, borderRadius: 10, padding: '12px 18px', background: '#e85d04', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Reload SMART DINE</button>
        </section>
      </main>;
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(<React.StrictMode><AppErrorBoundary><BrowserRouter><App /></BrowserRouter></AppErrorBoundary></React.StrictMode>);

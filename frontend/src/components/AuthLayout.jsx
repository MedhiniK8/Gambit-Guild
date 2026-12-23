import { Link } from 'react-router-dom';
import Brand from './Brand';

export default function AuthLayout({ children, eyebrow = 'A considered place to play', title, description }) {
  return (
    <main className="auth-shell">
      <aside className="auth-art">
        <Brand light />
        <div>
          <span className="eyebrow">{eyebrow}</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <p className="eyebrow" style={{ color: '#c4d0c7' }}>Gambit Guild · Tournament Platform</p>
      </aside>
      <section className="auth-panel">
        {children}
        <div style={{ marginTop: 18 }}>
          <Link className="text-link" to="/">← Back to home</Link>
        </div>
      </section>
    </main>
  );
}

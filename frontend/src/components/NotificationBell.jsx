import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { NavLink, useNavigate } from 'react-router-dom';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { InlineAlert, StatusBadge } from './ui';
import { relatedNotificationPath, relativeTime } from '../utils/uiHelpers';

export { relatedNotificationPath, relativeTime };

export default function NotificationBell() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const popoverId = useId();

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const data = await api.get('/notifications');
      setItems(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return undefined;
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [user, load]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onMouseDown = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open]);

  if (!user) return null;

  const markRead = async (item) => {
    if (!item.isRead) {
      try {
        await api.patch(`/notifications/${item._id}/read`, {});
        setItems((curr) => curr.map((n) => (n._id === item._id ? { ...n, isRead: true } : n)));
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch (err) {
        setError(err.message);
      }
    }
    setOpen(false);
    navigate(relatedNotificationPath(item, user.role));
  };

  const markAllRead = async () => {
    setError('');
    try {
      await api.post('/notifications/read-all', {});
      setItems((curr) => curr.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn"
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => { const next = !open; setOpen(next); if (next) load(); }}
      >
        <Bell size={18} aria-hidden="true" />
        {unreadCount > 0 && (
          <StatusBadge tone="warning" dot={false}>{unreadCount}</StatusBadge>
        )}
      </button>
      {open && (
        <div id={popoverId} className="notif-popover" role="region" aria-label="Recent notifications">
          <div className="panel-header" style={{ marginBottom: 10 }}>
            <strong>Notifications</strong>
            <div className="list-card-actions">
              {unreadCount > 0 && (
                <button type="button" className="btn btn-quiet btn-sm" onClick={markAllRead}>
                  <CheckCheck size={14} /> Mark all
                </button>
              )}
              <NavLink className="text-link" to="/notifications" onClick={() => setOpen(false)}>
                Full inbox
              </NavLink>
            </div>
          </div>
          <InlineAlert tone="error" message={error} />
          {loading ? (
            <p className="muted">Loading notifications…</p>
          ) : !items.length ? (
            <p className="muted">No notifications yet.</p>
          ) : (
            <div className="list-stack">
              {items.slice(0, 6).map((item) => (
                <button
                  key={item._id}
                  type="button"
                  className={`notif-item ${item.isRead ? '' : 'unread'}`}
                  onClick={() => markRead(item)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{item.title}</strong>
                    <small className="muted">{relativeTime(item.createdAt)}</small>
                  </div>
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>{item.message}</p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

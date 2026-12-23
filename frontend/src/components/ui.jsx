import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, Info, X, AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getNextTabIndex, getTabA11yIds, getTrapFocusTargetIndex } from '../utils/uiHelpers';

const overlayStack = [];
let rootSavedState = null;

function setBackgroundInert(active) {
  if (typeof document === 'undefined') return;
  const rootEl = document.getElementById('root');
  if (active) {
    if (!rootSavedState) {
      rootSavedState = {
        overflow: document.body.style.overflow,
        inert: rootEl ? Boolean(rootEl.inert) : false,
        ariaHidden: rootEl ? rootEl.getAttribute('aria-hidden') : null
      };
      document.body.style.overflow = 'hidden';
      if (rootEl) {
        rootEl.inert = true;
        rootEl.setAttribute('aria-hidden', 'true');
      }
    }
  } else if (rootSavedState) {
    document.body.style.overflow = rootSavedState.overflow;
    if (rootEl) {
      rootEl.inert = rootSavedState.inert;
      if (rootSavedState.ariaHidden === null) {
        rootEl.removeAttribute('aria-hidden');
      } else {
        rootEl.setAttribute('aria-hidden', rootSavedState.ariaHidden);
      }
    }
    rootSavedState = null;
  }
}

function getFocusableElements(container) {
  if (!container) return [];
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])'
  ].join(', ');
  return Array.from(container.querySelectorAll(selector)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true'
  );
}

function useAccessibleOverlay({ open, onClose, canClose = true, panelRef }) {
  const overlayId = useId();
  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(canClose);
  onCloseRef.current = onClose;
  canCloseRef.current = canClose;

  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined;

    const previousFocus = document.activeElement;
    overlayStack.push(overlayId);
    setBackgroundInert(true);

    const panel = panelRef.current;
    if (panel) {
      const formField = panel.querySelector(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])'
      );
      const focusables = getFocusableElements(panel);
      const initialTarget = formField || focusables[0] || panel;
      if (typeof initialTarget?.focus === 'function') {
        initialTarget.focus();
      }
    }

    const onKeyDown = (event) => {
      if (overlayStack[overlayStack.length - 1] !== overlayId) return;
      if (event.key === 'Escape') {
        if (canCloseRef.current && onCloseRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }
      if (event.key === 'Tab') {
        const container = panelRef.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (!focusables.length) {
          event.preventDefault();
          container.focus();
          return;
        }
        const activeIndex = focusables.indexOf(document.activeElement);
        const nextIndex = getTrapFocusTargetIndex(activeIndex, focusables.length, event.shiftKey);
        if (nextIndex !== -1 && focusables[nextIndex]) {
          event.preventDefault();
          focusables[nextIndex].focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      const idx = overlayStack.lastIndexOf(overlayId);
      if (idx !== -1) overlayStack.splice(idx, 1);
      if (overlayStack.length === 0) {
        setBackgroundInert(false);
      }
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
    };
  }, [open, overlayId, panelRef]);
}

export function Breadcrumbs({ items = [] }) {
  if (!items.length) return null;
  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      {items.map((item, idx) => (
        <span key={idx}>
          {idx > 0 && <span aria-hidden="true"> / </span>}
          {item.to ? <Link to={item.to}>{item.label}</Link> : <span aria-current="page">{item.label}</span>}
        </span>
      ))}
    </nav>
  );
}

export function PageHeader({ eyebrow, title, subtitle, breadcrumbs, actions }) {
  return (
    <div className="page-header">
      <div className="page-header-copy">
        <Breadcrumbs items={breadcrumbs} />
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </div>
  );
}

export function MetricGrid({ items = [] }) {
  if (!items.length) return null;
  return (
    <div className="metric-grid">
      {items.map((item) => (
        <div className="metric-card" key={item.label}>
          <div className="metric-card-label">{item.label}</div>
          <div className="metric-card-value">{item.value}</div>
          {item.note && <div className="metric-card-note">{item.note}</div>}
        </div>
      ))}
    </div>
  );
}

const TONE_CLASSES = {
  success: 'badge-success',
  warning: 'badge-warning',
  danger: 'badge-danger',
  info: 'badge-info',
  neutral: 'badge-neutral'
};

export function StatusBadge({ tone = 'neutral', children, dot = true }) {
  return (
    <span className={`badge ${TONE_CLASSES[tone] || 'badge-neutral'}`}>
      {dot && <span className="badge-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function SectionTabs({ tabs = [], activeTab, onChange, label = 'Section navigation', idPrefix = '' }) {
  const tabRefs = useRef([]);

  const handleKeyDown = (event, index) => {
    const nextIndex = getNextTabIndex(event.key, index, tabs.length);
    if (nextIndex === -1) return;
    event.preventDefault();
    const targetTab = tabs[nextIndex];
    if (targetTab) {
      onChange(targetTab.id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className="tabs-bar" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => {
        const selected = tab.id === activeTab;
        const { tabId, panelId } = getTabA11yIds(idPrefix, tab.id);
        return (
          <button
            key={tab.id}
            ref={(el) => { tabRefs.current[index] = el; }}
            id={tabId}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            className="tab-btn"
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {tab.count !== undefined && tab.count !== null && (
              <span className="tab-count">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const ALERT_ICONS = {
  error: AlertCircle,
  success: CheckCircle2,
  warning: AlertTriangle,
  info: Info
};

export function InlineAlert({ tone = 'error', message, action, onDismiss }) {
  if (!message) return null;
  const Icon = ALERT_ICONS[tone] || AlertCircle;
  return (
    <div
      className={`inline-alert inline-alert-${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
    >
      <div className="inline-alert-body">
        <Icon size={16} aria-hidden="true" />
        <div>
          <div>{message}</div>
          {action && <div style={{ marginTop: 6 }}>{action}</div>}
        </div>
      </div>
      {onDismiss && (
        <button type="button" className="icon-btn" aria-label="Dismiss message" onClick={onDismiss}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon, title, description, action }) {
  return (
    <div className="empty-state">
      {icon}
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function LoadingState({ message = 'Loading…' }) {
  return (
    <div className="loading-state" role="status" aria-live="polite">
      {message}
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  confirmTone = 'primary',
  busy = false,
  confirmDisabled = false,
  error = '',
  onCancel,
  onConfirm,
  children
}) {
  const panelRef = useRef(null);
  const headingId = useId();
  const descriptionId = useId();

  useAccessibleOverlay({
    open,
    onClose: onCancel,
    canClose: !busy,
    panelRef
  });

  if (!open) return null;
  const content = (
    <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget && !busy) onCancel?.(); }}>
      <section
        ref={panelRef}
        tabIndex={-1}
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={description ? descriptionId : undefined}
      >
        <div className="panel-header">
          <div>
            <h2 id={headingId}>{title}</h2>
            {description && <p id={descriptionId}>{description}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label="Close dialog" disabled={busy} onClick={() => !busy && onCancel?.()}>
            <X size={17} />
          </button>
        </div>
        <InlineAlert tone="error" message={error} />
        <div className="form-stack">{children}</div>
        <div className="list-card-actions" style={{ marginTop: 18, justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => !busy && onCancel?.()}>Cancel</button>
          <button
            type="button"
            className={`btn ${confirmTone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy || confirmDisabled}
            onClick={onConfirm}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

export function DetailDrawer({ open, title, subtitle, onClose, children }) {
  const panelRef = useRef(null);
  const headingId = useId();
  const subtitleId = useId();

  useAccessibleOverlay({
    open,
    onClose,
    canClose: true,
    panelRef
  });

  if (!open) return null;
  const content = (
    <div className="drawer-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <aside
        ref={panelRef}
        tabIndex={-1}
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={subtitle ? subtitleId : undefined}
      >
        <div className="panel-header">
          <div>
            <h2 id={headingId}>{title}</h2>
            {subtitle && <p id={subtitleId}>{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label="Close details panel" onClick={() => onClose?.()}>
            <X size={18} />
          </button>
        </div>
        {children}
      </aside>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

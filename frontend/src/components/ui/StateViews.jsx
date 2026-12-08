import React from 'react';

export function LoadingState({ message = 'Đang tải dữ liệu…', compact = false }) {
  return (
    <div className={`state-box state-loading ${compact ? 'compact' : ''}`} role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function EmptyState({ title, description, action, badge }) {
  return (
    <div className="state-box state-empty">
      {badge && <span className="status-badge badge-neutral">{badge}</span>}
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="state-action">{action}</div>}
    </div>
  );
}

export function ErrorNotice({ error }) {
  if (!error) return null;
  return (
    <div className="notice error" role="alert">
      <strong>{error.message}</strong>
      {error.detail && <p>Chi tiết: {error.detail}</p>}
      {error.traceId && <small>Mã tra cứu: {error.traceId}</small>}
    </div>
  );
}

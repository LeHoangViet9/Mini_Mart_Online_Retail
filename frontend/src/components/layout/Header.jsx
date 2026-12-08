import React, { useState } from 'react';

export function Header({
  title,
  subtitle,
  onOpenMenu,
  onSearchSubmit,
  notificationCount = 0,
  onToggleNotifications,
}) {
  const [query, setQuery] = useState('');

  function handleSubmit(event) {
    event.preventDefault();
    if (onSearchSubmit) onSearchSubmit(query.trim());
  }

  return (
    <header className="app-header">
      <div className="header-left">
        <button
          type="button"
          className="icon-button menu-toggle"
          aria-label="Mở menu điều hướng"
          onClick={onOpenMenu}
        >
          ☰
        </button>
        <div className="header-titles">
          <span className="header-breadcrumb">MiniMart Retail / {title}</span>
          <strong className="header-page-title">{subtitle || title}</strong>
        </div>
      </div>

      <div className="header-right">
        <form className="header-search" role="search" onSubmit={handleSubmit}>
          <input
            type="search"
            aria-label="Tìm nhanh mã đơn, sản phẩm hoặc khách hàng"
            placeholder="Tìm mã đơn UUID hoặc ID…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </form>

        <button
          type="button"
          className="icon-button notification-btn"
          aria-label="Thông báo hệ thống"
          onClick={onToggleNotifications}
        >
          <span aria-hidden="true">🔔</span>
          {notificationCount > 0 && <span className="notif-count">{notificationCount}</span>}
        </button>

        <div className="account-chip" title="Hệ thống chưa bật xác thực">
          <span className="account-avatar" aria-hidden="true">DM</span>
          <div className="account-meta">
            <strong>Demo Operator</strong>
            <small>No-Auth Mode</small>
          </div>
        </div>
      </div>
    </header>
  );
}

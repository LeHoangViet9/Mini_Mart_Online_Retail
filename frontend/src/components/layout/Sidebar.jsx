import React from 'react';

export const NAV_ITEMS = [
  { id: 'pos', label: 'Bán hàng (POS)', badge: 'Live', icon: '⊞' },
  { id: 'dashboard', label: 'Tổng quan', badge: 'Live', icon: '◔' },
  { id: 'products', label: 'Sản phẩm', badge: 'Live', icon: '◫' },
  { id: 'customers', label: 'Khách hàng', badge: 'Live', icon: '◎' },
  { id: 'orders', label: 'Đơn hàng', badge: 'Live', icon: '☰' },
  { id: 'shipping', label: 'Vận chuyển', badge: 'Live', icon: '⌖' },
];

export function Sidebar({ activeRoute, onNavigate, open, onClose }) {
  return (
    <>
      {open && <div className="sidebar-backdrop" aria-hidden="true" onClick={onClose} />}
      <aside className={`app-sidebar ${open ? 'open' : ''}`} aria-label="Điều hướng chính">
        <div className="sidebar-brand-row">
          <a
            className="brand"
            href="#pos"
            onClick={(event) => {
              event.preventDefault();
              onNavigate('pos');
              onClose();
            }}
          >
            <span className="brand-icon" aria-hidden="true">
              m<span>•</span>
            </span>
            MiniMart<span className="brand-dot" aria-hidden="true">.</span>
          </a>
          <button
            type="button"
            className="icon-button sidebar-close"
            aria-label="Đóng menu"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="sidebar-section-label">QUẢN LÝ BÁN LẺ</div>
        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const active = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  onNavigate(item.id);
                  onClose();
                }}
              >
                <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                <span className="nav-label">{item.label}</span>
                <span className={`nav-pill ${item.badge === 'Live' ? 'live' : ''}`}>{item.badge}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="gateway-pill">
            <span className="status-dot live" aria-hidden="true" />
            <div>
              <strong>API Gateway</strong>
              <small>/api/* · Same-origin</small>
            </div>
          </div>
          <p className="sidebar-note">Phiên bản demo · Không yêu cầu đăng nhập</p>
        </div>
      </aside>
    </>
  );
}

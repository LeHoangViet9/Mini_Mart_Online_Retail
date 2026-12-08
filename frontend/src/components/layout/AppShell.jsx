import React, { useState } from 'react';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { ToastContainer } from '../ui/ToastContainer';

export function AppShell({
  activeRoute,
  onNavigate,
  pageTitle,
  pageSubtitle,
  onQuickSearch,
  toasts,
  onDismissToast,
  onNotify,
  children,
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="app-shell">
      <Sidebar
        activeRoute={activeRoute}
        onNavigate={onNavigate}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
      />
      <div className="app-main-column">
        <Header
          title={pageTitle}
          subtitle={pageSubtitle}
          onOpenMenu={() => setMenuOpen(true)}
          onSearchSubmit={onQuickSearch}
          notificationCount={toasts?.length || 0}
          onToggleNotifications={() =>
            onNotify?.({
              type: 'info',
              title: 'Trạng thái kết nối',
              message: 'Frontend kết nối trực tiếp API Gateway qua /api/* (5 endpoint công khai).',
            })
          }
        />
        <main className="app-content">{children}</main>
        <footer className="app-footer">
          <a className="brand" href="#pos" onClick={(e) => { e.preventDefault(); onNavigate('pos'); }}>
            MiniMart.
          </a>
          <p>Phiên bản demo · Không cần đăng nhập · Không thanh toán thật</p>
          <span>Modern Retail Management System</span>
        </footer>
      </div>
      <ToastContainer toasts={toasts} onDismiss={onDismissToast} />
    </div>
  );
}

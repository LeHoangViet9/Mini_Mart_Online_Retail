import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../../App';
import { ConfirmModal } from '../ui/ConfirmModal';
import { StatusBadge } from '../ui/StatusBadge';

const product = { id: 1, name: 'Gạo thơm', price: 25000, stock: 1000 };

afterEach(() => vi.unstubAllGlobals());

describe('Phase 2 Layout & Design System', () => {
  it('navigates between POS and Phase placeholder pages via Sidebar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify(product), { status: 200, headers: { 'Content-Type': 'application/json' } }),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('Gạo thơm');

    await user.click(screen.getByRole('button', { name: /Tổng quan/ }));
    expect(screen.getByText('Dashboard Quản trị MiniMart')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Mở POS bán hàng/ }));
    await screen.findByText('Gạo thơm');
  });

  it('triggers toast on quick search and notification click', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify(product), { status: 200, headers: { 'Content-Type': 'application/json' } }),
        ),
      ),
    );
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText('Gạo thơm');

    const searchInput = screen.getByLabelText(/Tìm nhanh mã đơn/);
    await user.type(searchInput, '123{Enter}');
    expect(screen.getByText(/Đã ghi nhận từ khóa "123"/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Thông báo hệ thống' }));
    expect(screen.getByText(/Frontend kết nối trực tiếp API Gateway/)).toBeTruthy();
  });

  it('renders ConfirmModal and StatusBadge properly', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(
      <>
        <StatusBadge status="CONFIRMED" />
        <ConfirmModal
          open
          title="Xác nhận thao tác"
          message="Bạn có chắc chắn?"
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </>,
    );

    expect(screen.getByText('Đã xác nhận (CONFIRMED)')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Xác nhận' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Hủy' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShippingPage } from './ShippingPage';

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('ShippingPage', () => {
  it('shows unknown initial status and unavailable shipments notice', () => {
    render(<ShippingPage />);

    expect(screen.getByText('Chưa xác định')).toBeTruthy();
    expect(screen.getByText(/Backend chưa hỗ trợ GET \/api\/shipping\/rejection/)).toBeTruthy();
    expect(screen.getByText('Chưa có GET /api/shipments')).toBeTruthy();
  });

  it('requires ConfirmModal before calling PUT /api/shipping/rejection', async () => {
    const mockFetch = vi.fn().mockResolvedValue(jsonResponse({ rejectOutsideZone: true }));
    vi.stubGlobal('fetch', mockFetch);
    const onNotify = vi.fn();
    const user = userEvent.setup();

    render(<ShippingPage onNotify={onNotify} />);

    await user.click(screen.getByRole('button', { name: 'Bật từ chối đơn OUTSIDE' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Bật từ chối' }));
    await screen.findByText('Đang bật từ chối OUTSIDE');

    expect(mockFetch).toHaveBeenCalledWith(
      '/api/shipping/rejection',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ rejectOutsideZone: true }),
      }),
    );
    expect(onNotify).toHaveBeenCalled();
  });
});

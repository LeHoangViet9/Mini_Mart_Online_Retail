import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DashboardPage } from './DashboardPage';

const product = { id: 1, name: 'MiniMart milk', price: 25000, stock: 8 };
const customer = { id: 1, name: 'Demo customer', balance: 9900000 };

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

afterEach(() => vi.unstubAllGlobals());

describe('DashboardPage', () => {
  it('loads real product & customer data and clearly marks unsupported metrics', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (url === '/api/products/1') return jsonResponse(product);
        if (url === '/api/customers/1') return jsonResponse(customer);
        return jsonResponse({}, 404);
      }),
    );

    render(<DashboardPage sessionOrders={[]} />);

    await screen.findByText('8 sp');
    expect(screen.getByText(/MiniMart milk/)).toBeTruthy();
    expect(screen.getByText('Sắp hết hàng')).toBeTruthy();
    expect(screen.getByText('Demo customer')).toBeTruthy();
    expect(screen.getAllByText('Chưa có API').length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText('Chưa có đơn hàng trong phiên')).toBeTruthy();
  });

  it('computes session revenue/counts and looks up an order via GET', async () => {
    const onOrderRecorded = vi.fn();
    const fetchedOrder = {
      id: '2f14a16e-9696-4d37-80f7-32f3951c6207',
      status: 'CONFIRMED',
      amount: 50000,
      refunded: false,
      reason: null,
    };

    const mockFetch = vi.fn(async (url) => {
      if (url === '/api/products/1') return jsonResponse(product);
      if (url === '/api/customers/1') return jsonResponse(customer);
      if (url.startsWith('/api/orders/')) return jsonResponse(fetchedOrder);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', mockFetch);

    const user = userEvent.setup();
    render(
      <DashboardPage
        sessionOrders={[
          fetchedOrder,
          { id: 'd21a98b2-21c0-42c1-bd4e-ad8b8e543201', status: 'CANCELLED', amount: 25000, refunded: true, reason: 'OUTSIDE_DELIVERY_ZONE' },
        ]}
        onOrderRecorded={onOrderRecorded}
      />,
    );

    await screen.findByText('8 sp');
    expect(screen.getByText(/1 xác nhận · 1 hủy · 0 chờ/)).toBeTruthy();

    await user.type(screen.getByLabelText(/Nhập UUID đơn hàng/), '2f14a16e-9696-4d37-80f7-32f3951c6207');
    await user.click(screen.getByRole('button', { name: 'Tra cứu' }));

    expect(onOrderRecorded).toHaveBeenCalledWith(expect.objectContaining(fetchedOrder));
    expect(mockFetch).toHaveBeenCalledWith('/api/orders/2f14a16e-9696-4d37-80f7-32f3951c6207', expect.any(Object));
  });

  it('shows error state when backend fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 502)));

    render(<DashboardPage sessionOrders={[]} />);

    await screen.findByRole('alert');
    expect(screen.getByText(/Gateway chưa kết nối được dịch vụ/)).toBeTruthy();
  });
});

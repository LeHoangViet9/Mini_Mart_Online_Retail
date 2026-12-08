import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OrdersPage } from './OrdersPage';

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Trace-Id': 'trace-order-1' },
  });

afterEach(() => vi.unstubAllGlobals());

describe('OrdersPage', () => {
  it('validates UUID format before calling GET /api/orders/{uuid}', async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);
    const user = userEvent.setup();

    render(<OrdersPage sessionOrders={[]} />);

    await user.type(screen.getByLabelText('UUID đơn hàng cần tra cứu'), 'invalid-id');
    await user.click(screen.getByRole('button', { name: 'Tra cứu đơn' }));

    expect(screen.getByText(/đúng định dạng UUID/)).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('looks up an order by UUID and filters session orders by status', async () => {
    const uuid = '2f14a16e-9696-4d37-80f7-32f3951c6207';
    const order1 = { id: uuid, status: 'CONFIRMED', amount: 50000, refunded: false, reason: null, traceId: 'trace-1' };
    const order2 = {
      id: 'd21a98b2-21c0-42c1-bd4e-ad8b8e543201',
      status: 'CANCELLED',
      amount: 25000,
      refunded: true,
      reason: 'OUTSIDE_DELIVERY_ZONE',
      traceId: 'trace-2',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(order1)));
    const onOrderRecorded = vi.fn();
    const user = userEvent.setup();

    render(<OrdersPage sessionOrders={[order2]} onOrderRecorded={onOrderRecorded} />);

    await user.type(screen.getByLabelText('UUID đơn hàng cần tra cứu'), uuid);
    await user.click(screen.getByRole('button', { name: 'Tra cứu đơn' }));

    expect(onOrderRecorded).toHaveBeenCalledWith(order1);

    await user.selectOptions(screen.getByLabelText('Lọc trạng thái đơn hàng'), 'CONFIRMED');
    expect(screen.getByText('Chưa có đơn hàng phù hợp trong phiên')).toBeTruthy();
  });
});

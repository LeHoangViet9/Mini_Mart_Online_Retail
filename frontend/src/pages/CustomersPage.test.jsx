import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CustomersPage } from './CustomersPage';

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('CustomersPage', () => {
  it('loads customer #1 on mount and shows unavailable history notices', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ id: 1, name: 'Demo customer', balance: 9900000 })));
    const onCustomerLoaded = vi.fn();

    function Wrapper() {
      const [items, setItems] = React.useState([]);
      return (
        <CustomersPage
          sessionCustomers={items}
          onCustomerLoaded={(c) => {
            onCustomerLoaded(c);
            setItems([c]);
          }}
        />
      );
    }

    render(<Wrapper />);

    await screen.findByRole('heading', { name: 'Demo customer' });
    expect(screen.getByText('Lịch sử giao dịch & đơn: Chưa có API')).toBeTruthy();
    expect(screen.getAllByText('Chưa có API').length).toBe(2);
    expect(onCustomerLoaded).toHaveBeenCalledWith({ id: 1, name: 'Demo customer', balance: 9900000 });
  });

  it('looks up customer by ID, handles 404, and filters loaded list', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ reason: 'CUSTOMER_NOT_FOUND' }, 404)));
    const user = userEvent.setup();

    render(<CustomersPage sessionCustomers={[{ id: 1, name: 'Demo customer', balance: 9900000 }]} />);

    const idInput = screen.getByLabelText('Mã khách hàng cần tra cứu');
    await user.clear(idInput);
    await user.type(idInput, '99');
    await user.click(screen.getByRole('button', { name: 'Tra cứu khách hàng' }));

    await screen.findByRole('alert');
    expect(screen.getByText('Không tìm thấy khách hàng.')).toBeTruthy();

    await user.type(screen.getByLabelText('Tìm khách hàng đã tải'), 'Không thấy');
    expect(screen.getByText('Không có khách hàng phù hợp')).toBeTruthy();
  });
});

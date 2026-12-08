import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StorefrontOrderPage } from './StorefrontOrderPage';

const prod1 = { id: 1, name: 'Sữa tươi', price: 25000, stock: 50 };
const prod2 = { id: 2, name: 'Bánh mì', price: 15000, stock: 8 };
const cust1 = { id: 1, name: 'Khách hàng Demo', balance: 500000 };

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('POS (StorefrontOrderPage)', () => {
  it('loads extra product by ID, enforces 1-product cart limit, and allows replace', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (url === '/api/products/1') return jsonResponse(prod1);
        if (url === '/api/products/2') return jsonResponse(prod2);
        return jsonResponse({}, 404);
      }),
    );

    function Wrapper() {
      const [products, setProducts] = React.useState([]);
      return (
        <StorefrontOrderPage
          sessionProducts={products}
          onProductLoaded={(p) => setProducts((cur) => [p, ...cur.filter((x) => x.id !== p.id)])}
        />
      );
    }

    const user = userEvent.setup();
    render(<Wrapper />);

    await screen.findByText('Sữa tươi', { selector: 'h3' });

    await user.type(screen.getByLabelText('Nạp nhanh sản phẩm theo ID'), '2');
    await user.click(screen.getByRole('button', { name: '+ Nạp SP' }));
    await screen.findByText('Bánh mì', { selector: 'h3' });

    await user.click(screen.getByRole('button', { name: 'Chọn vào giỏ' }));
    expect(screen.getByText(/Giới hạn giỏ hàng:/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Thay bằng Bánh mì/ }));
    expect(screen.getByLabelText(/Mã sản phẩm/).value).toBe('2');
  });

  it('looks up customer wallet on demand and adjusts quantity with stepper', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (url === '/api/products/1') return jsonResponse(prod1);
        if (url === '/api/customers/1') return jsonResponse(cust1);
        return jsonResponse({}, 404);
      }),
    );

    function Wrapper() {
      const [customers, setCustomers] = React.useState([]);
      return (
        <StorefrontOrderPage
          sessionCustomers={customers}
          onCustomerLoaded={(c) => setCustomers((cur) => [c, ...cur.filter((x) => x.id !== c.id)])}
        />
      );
    }

    const user = userEvent.setup();
    render(<Wrapper />);

    await screen.findByText('Sữa tươi', { selector: 'h3' });

    await user.click(screen.getByRole('button', { name: 'Kiểm tra ví' }));
    await screen.findByText('Khách hàng Demo');
    expect(screen.getByText(/500\.000/)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    expect(screen.getByLabelText(/Số lượng/).value).toBe('2');
  });
});

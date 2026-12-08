import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProductsPage } from './ProductsPage';

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

describe('ProductsPage', () => {
  it('loads product #1 on mount and shows low-stock warning + unavailable CRUD badge', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ id: 1, name: 'Sữa tươi', price: 25000, stock: 5 })));
    const onProductLoaded = vi.fn();

    function Wrapper() {
      const [items, setItems] = React.useState([]);
      return (
        <ProductsPage
          sessionProducts={items}
          onProductLoaded={(p) => {
            onProductLoaded(p);
            setItems([p]);
          }}
        />
      );
    }

    render(<Wrapper />);

    await screen.findByRole('heading', { name: 'Sữa tươi' });
    expect(screen.getByText(/Cảnh báo tồn kho thấp:/)).toBeTruthy();
    expect(screen.getByText('Thêm / Sửa / Xóa: Chưa có API')).toBeTruthy();
    expect(onProductLoaded).toHaveBeenCalledWith({ id: 1, name: 'Sữa tươi', price: 25000, stock: 5 });
  });

  it('looks up another product by ID, filters by name and stock status', async () => {
    const prod2 = { id: 2, name: 'Gạo ST25', price: 150000, stock: 50 };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(prod2)));
    const onProductLoaded = vi.fn();
    const user = userEvent.setup();

    render(
      <ProductsPage
        sessionProducts={[{ id: 1, name: 'Sữa tươi', price: 25000, stock: 5 }]}
        onProductLoaded={onProductLoaded}
      />,
    );

    const idInput = screen.getByLabelText('Mã sản phẩm cần tra cứu');
    await user.clear(idInput);
    await user.type(idInput, '2');
    await user.click(screen.getByRole('button', { name: 'Tra cứu sản phẩm' }));

    expect(onProductLoaded).toHaveBeenCalledWith(prod2);

    await user.type(screen.getByLabelText('Tìm sản phẩm đã tải'), 'Không tồn tại');
    expect(screen.getByText('Không có sản phẩm phù hợp')).toBeTruthy();
  });

  it('validates positive integer ID before calling API', async () => {
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);
    const user = userEvent.setup();

    render(<ProductsPage sessionProducts={[{ id: 1, name: 'Sữa tươi', price: 25000, stock: 50 }]} />);

    const idInput = screen.getByLabelText('Mã sản phẩm cần tra cứu');
    await user.clear(idInput);
    await user.type(idInput, '0');
    await user.click(screen.getByRole('button', { name: 'Tra cứu sản phẩm' }));

    expect(screen.getByText('Mã sản phẩm phải là số nguyên dương.')).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

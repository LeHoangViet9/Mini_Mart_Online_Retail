import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { money, request } from '../api';
import { EmptyState, ErrorNotice, LoadingState } from '../components/ui/StateViews';
import { StatusBadge } from '../components/ui/StatusBadge';

function getStockStatus(stock) {
  if (stock <= 0) return 'OUT_OF_STOCK';
  if (stock <= 10) return 'LOW_STOCK';
  return 'IN_STOCK';
}

export function ProductsPage({ sessionProducts = [], onProductLoaded }) {
  const [lookupId, setLookupId] = useState('1');
  const [loading, setLoading] = useState(sessionProducts.length === 0);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState(sessionProducts[0]?.id || 1);
  const [page, setPage] = useState(1);
  const pageSize = 6;

  const fetchProduct = useCallback(
    async (id, { signal, initial = false } = {}) => {
      if (initial) setLoading(true);
      else setLookupBusy(true);
      setError(null);
      try {
        const data = await request(`/products/${encodeURIComponent(id)}`, { signal });
        onProductLoaded?.(data);
        setSelectedId(data.id);
      } catch (err) {
        if (err.name !== 'AbortError') setError(err);
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setLookupBusy(false);
        }
      }
    },
    [onProductLoaded],
  );

  useEffect(() => {
    if (sessionProducts.length > 0) return undefined;
    const controller = new AbortController();
    fetchProduct(1, { signal: controller.signal, initial: true });
    return () => controller.abort();
  }, [sessionProducts.length, fetchProduct]);

  function handleLookup(event) {
    event.preventDefault();
    const id = Number(lookupId.trim());
    if (!Number.isSafeInteger(id) || id < 1) {
      setError(new Error('Mã sản phẩm phải là số nguyên dương.'));
      return;
    }
    fetchProduct(id);
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessionProducts.filter((item) => {
      const status = getStockStatus(item.stock);
      if (stockFilter !== 'ALL' && status !== stockFilter) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || String(item.id).includes(q);
    });
  }, [sessionProducts, search, stockFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const selected = sessionProducts.find((p) => p.id === selectedId) || paged[0] || sessionProducts[0] || null;
  const lowStockItems = sessionProducts.filter((p) => p.stock <= 10);

  return (
    <div className="page-container management-page">
      <div className="dashboard-toolbar">
        <div>
          <span className="eyebrow">
            <i /> CATALOG SERVICE
          </span>
          <h1 className="dashboard-title">Quản lý sản phẩm</h1>
          <p className="dashboard-subtitle">
            Tra cứu sản phẩm thực tế qua GET /api/products/&#123;id&#125; và theo dõi tồn kho trong phiên.
          </p>
        </div>
        <div className="toolbar-actions">
          <StatusBadge status="UNAVAILABLE" label="Thêm / Sửa / Xóa: Chưa có API" />
        </div>
      </div>

      {lowStockItems.length > 0 && (
        <div className="notice warning" role="status">
          <strong>Cảnh báo tồn kho thấp:</strong> {lowStockItems.map((p) => `${p.name} (#${p.id}: ${p.stock} sp)`).join(', ')}.
        </div>
      )}

      <section className="surface-card">
        <form className="lookup-bar" noValidate onSubmit={handleLookup}>
          <label className="lookup-field">
            <span>Tra cứu sản phẩm theo ID *</span>
            <div className="inline-lookup-form">
              <input
                type="number"
                min="1"
                step="1"
                aria-label="Mã sản phẩm cần tra cứu"
                placeholder="Nhập mã sản phẩm (vd: 1)"
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={lookupBusy || loading}>
                {lookupBusy ? 'Đang tải…' : 'Tra cứu sản phẩm'}
              </button>
            </div>
          </label>

          <label className="lookup-field">
            <span>Tìm kiếm trong phiên (Tên hoặc ID)</span>
            <input
              type="search"
              aria-label="Tìm sản phẩm đã tải"
              placeholder="Lọc theo tên hoặc mã…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>

          <label className="lookup-field">
            <span>Lọc trạng thái tồn kho</span>
            <select
              aria-label="Lọc trạng thái tồn kho"
              value={stockFilter}
              onChange={(e) => {
                setStockFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">Tất cả ({sessionProducts.length})</option>
              <option value="IN_STOCK">Còn hàng (&gt; 10)</option>
              <option value="LOW_STOCK">Sắp hết hàng (1–10)</option>
              <option value="OUT_OF_STOCK">Hết hàng (0)</option>
            </select>
          </label>
        </form>

        {error && <ErrorNotice error={error} />}

        {loading ? (
          <LoadingState message="Đang tải sản phẩm từ Catalog Service…" />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Không có sản phẩm phù hợp"
            description="Thử xóa bộ lọc hoặc tra cứu mã sản phẩm khác qua GET /api/products/{id}."
          />
        ) : (
          <div className="split-detail-grid">
            <div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Tên sản phẩm</th>
                      <th>Giá bán</th>
                      <th>Tồn kho</th>
                      <th>Trạng thái</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paged.map((item) => (
                      <tr key={item.id} className={selected?.id === item.id ? 'row-selected' : ''}>
                        <td className="mono-cell">#{item.id}</td>
                        <td>{item.name}</td>
                        <td>{money(item.price)}</td>
                        <td>{item.stock.toLocaleString('vi-VN')}</td>
                        <td>
                          <StatusBadge status={getStockStatus(item.stock)} />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => setSelectedId(item.id)}
                          >
                            Xem chi tiết
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="pagination-bar">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    ← Trước
                  </button>
                  <span>
                    Trang {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Sau →
                  </button>
                </div>
              )}
            </div>

            {selected && (
              <aside className="detail-panel" aria-label="Chi tiết sản phẩm">
                <span className="eyebrow muted">CHI TIẾT SẢN PHẨM #{selected.id}</span>
                <h3>{selected.name}</h3>
                <dl className="detail-dl">
                  <dt>Giá bán</dt>
                  <dd>{money(selected.price)}</dd>
                  <dt>Tồn kho</dt>
                  <dd>{selected.stock.toLocaleString('vi-VN')} sản phẩm</dd>
                  <dt>Trạng thái</dt>
                  <dd>
                    <StatusBadge status={getStockStatus(selected.stock)} />
                  </dd>
                </dl>
                <div className="delivery-note" style={{ marginTop: 16, marginBottom: 0 }}>
                  <strong>Lưu ý Backend:</strong> Catalog Service hiện chỉ mở endpoint đọc <code>GET /api/products/&#123;id&#125;</code>. Các thao tác danh sách toàn bộ và thêm/sửa/xóa sản phẩm chưa được Backend hỗ trợ.
                </div>
              </aside>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

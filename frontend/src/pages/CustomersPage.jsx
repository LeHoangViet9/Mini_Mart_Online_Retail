import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { money, request } from '../api';
import { EmptyState, ErrorNotice, LoadingState } from '../components/ui/StateViews';
import { StatusBadge } from '../components/ui/StatusBadge';

export function CustomersPage({ sessionCustomers = [], onCustomerLoaded }) {
  const [lookupId, setLookupId] = useState('1');
  const [loading, setLoading] = useState(sessionCustomers.length === 0);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(sessionCustomers[0]?.id || 1);
  const [page, setPage] = useState(1);
  const pageSize = 6;

  const fetchCustomer = useCallback(
    async (id, { signal, initial = false } = {}) => {
      if (initial) setLoading(true);
      else setLookupBusy(true);
      setError(null);
      try {
        const data = await request(`/customers/${encodeURIComponent(id)}`, { signal });
        onCustomerLoaded?.(data);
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
    [onCustomerLoaded],
  );

  useEffect(() => {
    if (sessionCustomers.length > 0) return undefined;
    const controller = new AbortController();
    fetchCustomer(1, { signal: controller.signal, initial: true });
    return () => controller.abort();
  }, [sessionCustomers.length, fetchCustomer]);

  function handleLookup(event) {
    event.preventDefault();
    const id = Number(lookupId.trim());
    if (!Number.isSafeInteger(id) || id < 1) {
      setError(new Error('Mã khách hàng phải là số nguyên dương.'));
      return;
    }
    fetchCustomer(id);
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessionCustomers.filter((item) => {
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || String(item.id).includes(q);
    });
  }, [sessionCustomers, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const selected = sessionCustomers.find((c) => c.id === selectedId) || paged[0] || sessionCustomers[0] || null;

  return (
    <div className="page-container management-page">
      <div className="dashboard-toolbar">
        <div>
          <span className="eyebrow">
            <i /> CUSTOMER SERVICE
          </span>
          <h1 className="dashboard-title">Quản lý khách hàng</h1>
          <p className="dashboard-subtitle">
            Tra cứu thông tin và số dư ví khách hàng qua GET /api/customers/&#123;id&#125;.
          </p>
        </div>
        <div className="toolbar-actions">
          <StatusBadge status="UNAVAILABLE" label="Lịch sử giao dịch & đơn: Chưa có API" />
        </div>
      </div>

      <section className="surface-card">
        <form className="lookup-bar lookup-bar-2col" noValidate onSubmit={handleLookup}>
          <label className="lookup-field">
            <span>Tra cứu khách hàng theo ID *</span>
            <div className="inline-lookup-form">
              <input
                type="number"
                min="1"
                step="1"
                aria-label="Mã khách hàng cần tra cứu"
                placeholder="Nhập mã khách hàng (vd: 1)"
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={lookupBusy || loading}>
                {lookupBusy ? 'Đang tải…' : 'Tra cứu khách hàng'}
              </button>
            </div>
          </label>

          <label className="lookup-field">
            <span>Tìm kiếm trong phiên (Tên hoặc ID)</span>
            <input
              type="search"
              aria-label="Tìm khách hàng đã tải"
              placeholder="Lọc theo tên hoặc mã…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>
        </form>

        {error && <ErrorNotice error={error} />}

        {loading ? (
          <LoadingState message="Đang tải khách hàng từ Customer Service…" />
        ) : filtered.length === 0 ? (
          <EmptyState
            title="Không có khách hàng phù hợp"
            description="Thử xóa từ khóa tìm kiếm hoặc tra cứu mã khách hàng khác qua GET /api/customers/{id}."
          />
        ) : (
          <div className="split-detail-grid">
            <div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Tên khách hàng</th>
                      <th>Số dư ví</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paged.map((item) => (
                      <tr key={item.id} className={selected?.id === item.id ? 'row-selected' : ''}>
                        <td className="mono-cell">#{item.id}</td>
                        <td>{item.name}</td>
                        <td>{money(item.balance)}</td>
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
              <aside className="detail-panel" aria-label="Chi tiết khách hàng">
                <span className="eyebrow muted">KHÁCH HÀNG #{selected.id}</span>
                <h3>{selected.name}</h3>
                <dl className="detail-dl">
                  <dt>Số dư ví hiện tại</dt>
                  <dd>
                    <strong>{money(selected.balance)}</strong>
                  </dd>
                  <dt>Lịch sử đơn hàng</dt>
                  <dd>
                    <StatusBadge status="UNAVAILABLE" label="Chưa có API" />
                  </dd>
                  <dt>Lịch sử giao dịch ví</dt>
                  <dd>
                    <StatusBadge status="UNAVAILABLE" label="Chưa có API" />
                  </dd>
                </dl>
                <div className="delivery-note" style={{ marginTop: 16, marginBottom: 0 }}>
                  <strong>Lưu ý Backend:</strong> Customer Service hiện chỉ mở endpoint <code>GET /api/customers/&#123;id&#125;</code>; chưa có API danh sách khách hàng, lịch sử giao dịch ví hoặc lịch sử đơn hàng theo khách.
                </div>
              </aside>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

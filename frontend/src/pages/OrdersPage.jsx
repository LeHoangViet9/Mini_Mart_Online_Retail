import React, { useMemo, useState } from 'react';
import { money, reasonMessage, request } from '../api';
import { EmptyState, ErrorNotice } from '../components/ui/StateViews';
import { StatusBadge } from '../components/ui/StatusBadge';

const UUID_REGEX = /^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/;

export function OrdersPage({ sessionOrders = [], onOrderRecorded, onNavigatePos }) {
  const [lookupId, setLookupId] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [selectedId, setSelectedId] = useState(sessionOrders[0]?.id || null);
  const [page, setPage] = useState(1);
  const pageSize = 6;

  async function fetchOrder(id) {
    setLookupBusy(true);
    setError(null);
    try {
      const order = await request(`/orders/${encodeURIComponent(id)}`);
      onOrderRecorded?.(order);
      setSelectedId(order.id);
      return true;
    } catch (err) {
      setError(err);
      return false;
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleLookup(event) {
    event.preventDefault();
    const trimmed = lookupId.trim();
    if (!UUID_REGEX.test(trimmed)) {
      setError(new Error('Mã đơn hàng phải đúng định dạng UUID (36 ký tự).'));
      return;
    }
    const ok = await fetchOrder(trimmed);
    if (ok) setLookupId('');
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessionOrders.filter((order) => {
      if (statusFilter !== 'ALL' && order.status !== statusFilter) return false;
      if (!q) return true;
      return (
        order.id.toLowerCase().includes(q) ||
        (order.traceId && order.traceId.toLowerCase().includes(q)) ||
        (order.reason && order.reason.toLowerCase().includes(q))
      );
    });
  }, [sessionOrders, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const selected = sessionOrders.find((o) => o.id === selectedId) || paged[0] || sessionOrders[0] || null;

  return (
    <div className="page-container management-page">
      <div className="dashboard-toolbar">
        <div>
          <span className="eyebrow">
            <i /> ORDER SERVICE
          </span>
          <h1 className="dashboard-title">Quản lý đơn hàng</h1>
          <p className="dashboard-subtitle">
            Tra cứu đơn hàng theo UUID qua GET /api/orders/&#123;uuid&#125; và theo dõi các đơn trong phiên.
          </p>
        </div>
        <div className="toolbar-actions">
          <StatusBadge status="UNAVAILABLE" label="Danh sách DB & Hủy đơn: Chưa có API" />
          <button type="button" className="btn btn-primary" onClick={onNavigatePos}>
            Tạo đơn tại POS →
          </button>
        </div>
      </div>

      <section className="surface-card">
        <form className="lookup-bar" noValidate onSubmit={handleLookup}>
          <label className="lookup-field">
            <span>Tra cứu đơn hàng theo UUID *</span>
            <div className="inline-lookup-form">
              <input
                type="text"
                aria-label="UUID đơn hàng cần tra cứu"
                placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={lookupBusy}>
                {lookupBusy ? 'Đang tra cứu…' : 'Tra cứu đơn'}
              </button>
            </div>
          </label>

          <label className="lookup-field">
            <span>Tìm trong phiên (Mã đơn / Trace ID / Lý do)</span>
            <input
              type="search"
              aria-label="Tìm đơn hàng trong phiên"
              placeholder="Lọc theo UUID hoặc Trace ID…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </label>

          <label className="lookup-field">
            <span>Lọc theo trạng thái</span>
            <select
              aria-label="Lọc trạng thái đơn hàng"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="ALL">Tất cả ({sessionOrders.length})</option>
              <option value="CONFIRMED">CONFIRMED</option>
              <option value="CANCELLED">CANCELLED</option>
              <option value="PENDING">PENDING</option>
            </select>
          </label>
        </form>

        {error && <ErrorNotice error={error} />}

        {filtered.length === 0 ? (
          <EmptyState
            title="Chưa có đơn hàng phù hợp trong phiên"
            description="Nhập UUID đơn hàng ở trên để gọi GET /api/orders/{uuid} hoặc tạo đơn mới từ màn hình POS."
          />
        ) : (
          <div className="split-detail-grid">
            <div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Mã đơn</th>
                      <th>Trạng thái</th>
                      <th>Số tiền</th>
                      <th>Hoàn tiền</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paged.map((order) => (
                      <tr key={order.id} className={selected?.id === order.id ? 'row-selected' : ''}>
                        <td className="mono-cell" title={order.id}>
                          {order.id.slice(0, 8)}…
                        </td>
                        <td>
                          <StatusBadge status={order.status} label={order.status} />
                        </td>
                        <td>{typeof order.amount === 'number' ? money(order.amount) : '—'}</td>
                        <td>{order.refunded ? 'Đã hoàn (true)' : 'Không (false)'}</td>
                        <td>
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => setSelectedId(order.id)}
                          >
                            Chi tiết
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
              <aside className="detail-panel" aria-label="Chi tiết đơn hàng">
                <div className="section-heading">
                  <span className="eyebrow muted">CHI TIẾT ĐƠN HÀNG</span>
                  <button
                    type="button"
                    className="text-button"
                    disabled={lookupBusy}
                    onClick={() => fetchOrder(selected.id)}
                  >
                    ↻ Làm mới
                  </button>
                </div>
                <dl className="detail-dl">
                  <dt>Mã đơn (UUID)</dt>
                  <dd className="mono-cell">{selected.id}</dd>
                  <dt>Trạng thái</dt>
                  <dd>
                    <StatusBadge status={selected.status} label={selected.status} />
                  </dd>
                  <dt>Tổng tiền</dt>
                  <dd>{typeof selected.amount === 'number' ? money(selected.amount) : 'Chưa cung cấp'}</dd>
                  <dt>Hoàn tiền (refunded)</dt>
                  <dd>{selected.refunded ? 'Đã hoàn tiền (true)' : 'Không (false)'}</dd>
                  <dt>Lý do (reason)</dt>
                  <dd>
                    {selected.reason
                      ? `${reasonMessage(selected.reason) || ''} (${selected.reason})`
                      : 'Không có'}
                  </dd>
                  <dt>Trace ID</dt>
                  <dd className="mono-cell">{selected.traceId || 'Chưa cung cấp'}</dd>
                </dl>
                <div className="delivery-note" style={{ marginTop: 16, marginBottom: 0 }}>
                  <strong>Lưu ý Backend:</strong> Order Service chưa mở API lấy danh sách tất cả đơn hàng và chưa có endpoint hủy đơn chủ động sau khi đã <code>CONFIRMED</code>.
                </div>
              </aside>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

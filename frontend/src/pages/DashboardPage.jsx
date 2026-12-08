import React, { useCallback, useEffect, useState } from 'react';
import { money, reasonMessage, request } from '../api';
import { EmptyState, ErrorNotice, LoadingState } from '../components/ui/StateViews';
import { StatusBadge } from '../components/ui/StatusBadge';

export function DashboardPage({ sessionOrders = [], onOrderRecorded, onNavigatePos }) {
  const [product, setProduct] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState(null);
  const [lookupId, setLookupId] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState(null);

  const loadSnapshot = useCallback(async (signal) => {
    setLoading(true);
    setApiError(null);
    try {
      const [prod, cust] = await Promise.all([
        request('/products/1', { signal }),
        request('/customers/1', { signal }),
      ]);
      setProduct(prod);
      setCustomer(cust);
    } catch (error) {
      if (error.name !== 'AbortError') setApiError(error);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadSnapshot(controller.signal);
    return () => controller.abort();
  }, [loadSnapshot]);

  async function handleOrderLookup(event) {
    event.preventDefault();
    const trimmed = lookupId.trim();
    if (!trimmed || lookupBusy) return;
    setLookupBusy(true);
    setLookupError(null);
    try {
      const order = await request(`/orders/${encodeURIComponent(trimmed)}`);
      onOrderRecorded?.(order);
      setLookupId('');
    } catch (error) {
      setLookupError(error);
    } finally {
      setLookupBusy(false);
    }
  }

  const confirmedOrders = sessionOrders.filter((o) => o.status === 'CONFIRMED');
  const cancelledOrders = sessionOrders.filter((o) => o.status === 'CANCELLED');
  const pendingOrders = sessionOrders.filter((o) => o.status === 'PENDING');
  const sessionRevenue = confirmedOrders.reduce((sum, o) => sum + (Number(o.amount) || 0), 0);
  const maxCount = Math.max(1, confirmedOrders.length, cancelledOrders.length, pendingOrders.length);

  const stockTone = !product
    ? 'UNAVAILABLE'
    : product.stock <= 0
      ? 'OUT_OF_STOCK'
      : product.stock <= 10
        ? 'LOW_STOCK'
        : 'IN_STOCK';

  return (
    <div className="page-container dashboard-page">
      <div className="dashboard-toolbar">
        <div>
          <span className="eyebrow">
            <i /> TỔNG QUAN HỆ THỐNG
          </span>
          <h1 className="dashboard-title">Dashboard Quản trị MiniMart</h1>
          <p className="dashboard-subtitle">
            Hiển thị dữ liệu thực từ API Gateway và tổng hợp giao dịch trong phiên hiện tại.
          </p>
        </div>
        <div className="toolbar-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={loading}
            onClick={() => loadSnapshot()}
          >
            ↻ {loading ? 'Đang tải…' : 'Làm mới dữ liệu'}
          </button>
          <button type="button" className="btn btn-primary" onClick={onNavigatePos}>
            Mở POS bán hàng →
          </button>
        </div>
      </div>

      {apiError && <ErrorNotice error={apiError} />}

      {loading ? (
        <div className="surface-card">
          <LoadingState message="Đang tải dữ liệu thực từ Catalog & Customer Service…" />
        </div>
      ) : (
        <>
          {/* Hàng 1: Dữ liệu thực từ API & Phiên hiện tại */}
          <section aria-labelledby="live-metrics-heading" className="dash-section">
            <div className="section-heading">
              <h2 id="live-metrics-heading">Số liệu thực từ API & Phiên làm việc</h2>
              <span className="status-badge badge-success">
                <span className="status-dot" aria-hidden="true" />
                Live API Data
              </span>
            </div>

            <div className="kpi-grid">
              <article className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">Sản phẩm #1 (Tồn kho)</span>
                  <span className="kpi-icon" aria-hidden="true">◫</span>
                </div>
                <strong className="kpi-value">
                  {product ? `${product.stock.toLocaleString('vi-VN')} sp` : '—'}
                </strong>
                <div className="kpi-meta">
                  <span>{product ? `${product.name} · ${money(product.price)}` : 'Chưa tải được'}</span>
                  {product && <StatusBadge status={stockTone} />}
                </div>
              </article>

              <article className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">Ví khách hàng #1</span>
                  <span className="kpi-icon" aria-hidden="true">◎</span>
                </div>
                <strong className="kpi-value">{customer ? money(customer.balance) : '—'}</strong>
                <div className="kpi-meta">
                  <span>{customer ? customer.name : 'Chưa tải được'}</span>
                  <small>GET /api/customers/1</small>
                </div>
              </article>

              <article className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">Doanh thu phiên (CONFIRMED)</span>
                  <span className="kpi-icon" aria-hidden="true">₫</span>
                </div>
                <strong className="kpi-value">{money(sessionRevenue)}</strong>
                <div className="kpi-meta">
                  <span>Từ {confirmedOrders.length} đơn CONFIRMED trong phiên</span>
                </div>
              </article>

              <article className="kpi-card">
                <div className="kpi-top">
                  <span className="kpi-label">Đơn đã ghi nhận trong phiên</span>
                  <span className="kpi-icon" aria-hidden="true">☰</span>
                </div>
                <strong className="kpi-value">{sessionOrders.length}</strong>
                <div className="kpi-meta">
                  <span>
                    {confirmedOrders.length} xác nhận · {cancelledOrders.length} hủy · {pendingOrders.length} chờ
                  </span>
                </div>
              </article>
            </div>
          </section>

          {/* Hàng 2: Các chỉ số toàn hệ thống chưa có API Backend */}
          <section aria-labelledby="unsupported-metrics-heading" className="dash-section">
            <div className="section-heading">
              <h2 id="unsupported-metrics-heading">Chỉ số tổng hợp toàn hệ thống</h2>
              <StatusBadge status="UNAVAILABLE" />
            </div>
            <div className="kpi-grid">
              <article className="kpi-card kpi-muted">
                <div className="kpi-top">
                  <span className="kpi-label">Tổng doanh thu hệ thống</span>
                  <StatusBadge status="UNAVAILABLE" label="Chưa có API" />
                </div>
                <strong className="kpi-value">—</strong>
                <small>Backend chưa mở endpoint thống kê doanh thu (theo ngày/tháng).</small>
              </article>

              <article className="kpi-card kpi-muted">
                <div className="kpi-top">
                  <span className="kpi-label">Tổng số đơn hàng DB</span>
                  <StatusBadge status="UNAVAILABLE" label="Chưa có API" />
                </div>
                <strong className="kpi-value">—</strong>
                <small>Chưa có GET /api/orders (chỉ hỗ trợ GET /api/orders/&#123;uuid&#125;).</small>
              </article>

              <article className="kpi-card kpi-muted">
                <div className="kpi-top">
                  <span className="kpi-label">Tổng số khách hàng</span>
                  <StatusBadge status="UNAVAILABLE" label="Chưa có API" />
                </div>
                <strong className="kpi-value">—</strong>
                <small>Chưa có GET /api/customers (chỉ hỗ trợ GET /api/customers/&#123;id&#125;).</small>
              </article>

              <article className="kpi-card kpi-muted">
                <div className="kpi-top">
                  <span className="kpi-label">Số sản phẩm & Top bán chạy</span>
                  <StatusBadge status="UNAVAILABLE" label="Chưa có API" />
                </div>
                <strong className="kpi-value">—</strong>
                <small>Chưa có GET /api/products hoặc endpoint xếp hạng bán chạy.</small>
              </article>
            </div>
          </section>

          {/* Hàng 3: Biểu đồ trạng thái phiên + Tra cứu đơn hàng */}
          <div className="dash-split">
            <section className="surface-card" aria-labelledby="chart-heading">
              <div className="section-heading">
                <h2 id="chart-heading">Trạng thái đơn hàng (Phiên hiện tại)</h2>
                <span className="nav-pill">{sessionOrders.length} đơn</span>
              </div>
              {sessionOrders.length === 0 ? (
                <EmptyState
                  title="Chưa có đơn hàng trong phiên"
                  description="Tạo đơn ở màn hình POS hoặc tra cứu theo UUID bên cạnh để xem biểu đồ phân bổ trạng thái thực tế."
                />
              ) : (
                <div className="bar-chart" role="img" aria-label="Biểu đồ phân bổ trạng thái đơn hàng trong phiên">
                  {[
                    { key: 'CONFIRMED', label: 'CONFIRMED', count: confirmedOrders.length, tone: 'success' },
                    { key: 'CANCELLED', label: 'CANCELLED', count: cancelledOrders.length, tone: 'warning' },
                    { key: 'PENDING', label: 'PENDING', count: pendingOrders.length, tone: 'neutral' },
                  ].map((item) => (
                    <div key={item.key} className="bar-row">
                      <div className="bar-label-row">
                        <span>{item.label}</span>
                        <strong>{item.count}</strong>
                      </div>
                      <div className="bar-track">
                        <div
                          className={`bar-fill bar-${item.tone}`}
                          style={{ width: `${Math.round((item.count / maxCount) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="surface-card" aria-labelledby="recent-orders-heading">
              <div className="section-heading">
                <h2 id="recent-orders-heading">Tra cứu & Đơn gần đây (Phiên)</h2>
              </div>

              <form className="inline-lookup-form" onSubmit={handleOrderLookup}>
                <input
                  type="text"
                  aria-label="Nhập UUID đơn hàng cần tra cứu"
                  placeholder="Nhập UUID đơn hàng (GET /api/orders/{uuid})…"
                  value={lookupId}
                  onChange={(e) => setLookupId(e.target.value)}
                />
                <button type="submit" className="btn btn-primary" disabled={lookupBusy || !lookupId.trim()}>
                  {lookupBusy ? 'Đang tra…' : 'Tra cứu'}
                </button>
              </form>

              {lookupError && <ErrorNotice error={lookupError} />}

              {sessionOrders.length > 0 && (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Mã đơn</th>
                        <th>Trạng thái</th>
                        <th>Số tiền</th>
                        <th>Hoàn tiền / Lý do</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sessionOrders.slice(0, 8).map((order) => (
                        <tr key={order.id}>
                          <td className="mono-cell" title={order.id}>
                            {order.id.slice(0, 8)}…
                          </td>
                          <td>
                            <StatusBadge status={order.status} label={order.status} />
                          </td>
                          <td>{typeof order.amount === 'number' ? money(order.amount) : '—'}</td>
                          <td>
                            {order.refunded ? 'Đã hoàn tiền' : 'Không'}
                            {order.reason ? ` · ${reasonMessage(order.reason) || order.reason}` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

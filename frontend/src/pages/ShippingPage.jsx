import React, { useState } from 'react';
import { request } from '../api';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { EmptyState, ErrorNotice } from '../components/ui/StateViews';
import { StatusBadge } from '../components/ui/StatusBadge';

export function ShippingPage({ onNotify }) {
  const [confirmedSetting, setConfirmedSetting] = useState(null);
  const [pendingTarget, setPendingTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function applySetting() {
    if (pendingTarget === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      const data = await request('/shipping/rejection', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rejectOutsideZone: pendingTarget }),
      });
      setConfirmedSetting(Boolean(data.rejectOutsideZone));
      onNotify?.({
        type: 'success',
        title: 'Đã cập nhật cấu hình Shipping',
        message: `rejectOutsideZone = ${String(Boolean(data.rejectOutsideZone))}`,
      });
      setPendingTarget(null);
    } catch (err) {
      setError(err);
      setPendingTarget(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-container management-page">
      <div className="dashboard-toolbar">
        <div>
          <span className="eyebrow">
            <i /> SHIPPING SERVICE
          </span>
          <h1 className="dashboard-title">Quản lý vận chuyển</h1>
          <p className="dashboard-subtitle">
            Cấu hình điều kiện từ chối đơn ngoài vùng giao (OUTSIDE) qua PUT /api/shipping/rejection.
          </p>
        </div>
        <div className="toolbar-actions">
          <StatusBadge status="UNAVAILABLE" label="Danh sách vận đơn: Chưa có API" />
        </div>
      </div>

      <div className="dash-split">
        <section className="surface-card" aria-labelledby="shipping-config-title">
          <div className="section-heading">
            <h2 id="shipping-config-title">Cấu hình từ chối đơn OUTSIDE</h2>
            {confirmedSetting === null ? (
              <StatusBadge status="UNAVAILABLE" label="Chưa xác định" />
            ) : confirmedSetting ? (
              <StatusBadge status="CANCELLED" label="Đang bật từ chối OUTSIDE" />
            ) : (
              <StatusBadge status="CONFIRMED" label="Đang tắt từ chối OUTSIDE" />
            )}
          </div>

          <p className="delivery-note" style={{ marginTop: 0 }}>
            {confirmedSetting === null
              ? 'Trạng thái hiện tại trên server chưa xác định vì Backend chưa hỗ trợ GET /api/shipping/rejection. Chỉ khi bạn thực hiện PUT bên dưới, trạng thái mới được xác nhận từ phản hồi của Backend.'
              : `Backend đã xác nhận cấu hình hiện tại: rejectOutsideZone = ${String(confirmedSetting)}.`}
          </p>

          <div className="toolbar-actions">
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => setPendingTarget(true)}
            >
              Bật từ chối đơn OUTSIDE
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => setPendingTarget(false)}
            >
              Tắt từ chối đơn OUTSIDE
            </button>
          </div>

          {error && <ErrorNotice error={error} />}

          {confirmedSetting !== null && !error && (
            <div className="notice success" role="status">
              <strong>Cập nhật thành công:</strong> <code>rejectOutsideZone = {String(confirmedSetting)}</code>
            </div>
          )}
        </section>

        <section className="surface-card" aria-labelledby="shipments-list-title">
          <div className="section-heading">
            <h2 id="shipments-list-title">Danh sách vận đơn (Shipments)</h2>
            <StatusBadge status="UNAVAILABLE" label="Chưa có GET /api/shipments" />
          </div>
          <EmptyState
            title="Chưa hỗ trợ danh sách vận đơn"
            description="Shipping Service hiện chỉ mở endpoint PUT /api/shipping/rejection để bật/tắt điều kiện từ chối ngoài vùng giao. Endpoint GET /api/shipments chưa có ở Backend."
          />
        </section>
      </div>

      <ConfirmModal
        open={pendingTarget !== null}
        title={pendingTarget ? 'Xác nhận bật từ chối đơn OUTSIDE?' : 'Xác nhận tắt từ chối đơn OUTSIDE?'}
        message={
          pendingTarget
            ? 'Khi bật, mọi đơn đặt hàng với khu vực OUTSIDE sẽ bị Shipping Service từ chối (HTTP 422), hoàn tiền và trả kho với trạng thái CANCELLED.'
            : 'Khi tắt, đơn hàng khu vực OUTSIDE sẽ được Shipping Service chấp nhận lập phiếu giao bình thường.'
        }
        confirmLabel={pendingTarget ? 'Bật từ chối' : 'Tắt từ chối'}
        tone={pendingTarget ? 'danger' : 'primary'}
        busy={busy}
        onConfirm={applySetting}
        onCancel={() => setPendingTarget(null)}
      />
    </div>
  );
}

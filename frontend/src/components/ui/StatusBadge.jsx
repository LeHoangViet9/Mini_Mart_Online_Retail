import React from 'react';

const STATUS_MAP = {
  CONFIRMED: { label: 'Đã xác nhận (CONFIRMED)', tone: 'success' },
  CANCELLED: { label: 'Đã hủy (CANCELLED)', tone: 'warning' },
  PENDING: { label: 'Chờ đối soát (PENDING)', tone: 'warning' },
  IN_STOCK: { label: 'Còn hàng', tone: 'success' },
  LOW_STOCK: { label: 'Sắp hết hàng', tone: 'warning' },
  OUT_OF_STOCK: { label: 'Hết hàng', tone: 'danger' },
  UNAVAILABLE: { label: 'Chưa hỗ trợ ở Backend', tone: 'neutral' },
};

export function StatusBadge({ status, label }) {
  const entry = STATUS_MAP[status] || { label: label || status, tone: 'neutral' };
  return (
    <span className={`status-badge badge-${entry.tone}`}>
      <span className="status-dot" aria-hidden="true" />
      {label || entry.label}
    </span>
  );
}

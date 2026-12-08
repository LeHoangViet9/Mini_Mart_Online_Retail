import React from 'react';
import { EmptyState } from '../components/ui/StateViews';

const PHASE_DETAILS = {
  dashboard: {
    badge: 'Phase 3 · Sẵn sàng kết nối',
    title: 'Tổng quan kinh doanh (Dashboard)',
    description:
      'Màn hình này sẽ hiển thị các chỉ số thực từ /api/products/{id}, /api/customers/{id} và lịch sử tra cứu đơn hàng trong phiên. Các chỉ số tổng hợp toàn hệ thống chưa có endpoint thống kê ở Backend sẽ được đánh dấu rõ.',
  },
  products: {
    badge: 'Phase 4 · Sẵn sàng kết nối',
    title: 'Quản lý sản phẩm',
    description:
      'Hỗ trợ tra cứu chi tiết sản phẩm theo mã qua GET /api/products/{id} và cảnh báo tồn kho. Chức năng danh sách toàn bộ và thêm/sửa/xóa sản phẩm hiện chưa được Backend hỗ trợ.',
  },
  customers: {
    badge: 'Phase 4 · Sẵn sàng kết nối',
    title: 'Quản lý khách hàng',
    description:
      'Hỗ trợ tra cứu thông tin và số dư ví khách hàng theo mã qua GET /api/customers/{id}. Danh sách khách hàng và lịch sử giao dịch ví chưa có endpoint ở Backend.',
  },
  orders: {
    badge: 'Phase 5 · Sẵn sàng kết nối',
    title: 'Quản lý đơn hàng',
    description:
      'Hỗ trợ tra cứu đơn hàng theo UUID qua GET /api/orders/{uuid} và theo dõi đơn đã tạo trong phiên. Backend chưa cung cấp endpoint danh sách tất cả đơn hàng.',
  },
  shipping: {
    badge: 'Phase 5 · Sẵn sàng kết nối',
    title: 'Quản lý vận chuyển',
    description:
      'Hỗ trợ bật/tắt điều kiện từ chối ngoài vùng giao (PUT /api/shipping/rejection) kèm hộp thoại xác nhận. Backend chưa cung cấp endpoint danh sách shipment.',
  },
};

export function PhasePlaceholderPage({ route, onBackToPos }) {
  const info = PHASE_DETAILS[route] || PHASE_DETAILS.dashboard;
  return (
    <div className="page-container">
      <div className="surface-card">
        <EmptyState
          badge={info.badge}
          title={info.title}
          description={info.description}
          action={
            <button type="button" className="btn btn-primary" onClick={onBackToPos}>
              Quay lại Bán hàng (POS)
            </button>
          }
        />
      </div>
    </div>
  );
}

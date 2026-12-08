import React, { useCallback, useRef, useState } from 'react';
import { AppShell } from './components/layout/AppShell';
import { NAV_ITEMS } from './components/layout/Sidebar';
import { StorefrontOrderPage } from './pages/StorefrontOrderPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProductsPage } from './pages/ProductsPage';
import { CustomersPage } from './pages/CustomersPage';
import { OrdersPage } from './pages/OrdersPage';
import { ShippingPage } from './pages/ShippingPage';
import './style.css';

export function App() {
  const [route, setRoute] = useState('pos');
  const [toasts, setToasts] = useState([]);
  const [sessionOrders, setSessionOrders] = useState([]);
  const [sessionProducts, setSessionProducts] = useState([]);
  const [sessionCustomers, setSessionCustomers] = useState([]);
  const toastSeq = useRef(0);

  const dismissToast = useCallback((id) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback((toast) => {
    const id = ++toastSeq.current;
    setToasts((current) => [...current.slice(-3), { id, ...toast }]);
  }, []);

  const recordOrder = useCallback((order) => {
    if (!order?.id) return;
    setSessionOrders((current) => [order, ...current.filter((item) => item.id !== order.id)]);
  }, []);

  const recordProduct = useCallback((product) => {
    if (!product?.id) return;
    setSessionProducts((current) => [product, ...current.filter((item) => item.id !== product.id)]);
  }, []);

  const recordCustomer = useCallback((customer) => {
    if (!customer?.id) return;
    setSessionCustomers((current) => [customer, ...current.filter((item) => item.id !== customer.id)]);
  }, []);

  function handleQuickSearch(query) {
    if (!query) {
      notify({ type: 'info', title: 'Tìm kiếm nhanh', message: 'Nhập mã sản phẩm, mã khách hàng hoặc UUID đơn hàng.' });
      return;
    }
    notify({
      type: 'info',
      title: 'Tìm kiếm nhanh',
      message: `Đã ghi nhận từ khóa "${query}".`,
    });
  }

  const activeMeta = NAV_ITEMS.find((item) => item.id === route) || NAV_ITEMS[0];

  return (
    <AppShell
      activeRoute={route}
      onNavigate={setRoute}
      pageTitle={activeMeta.label}
      pageSubtitle={route === 'pos' ? 'Bán hàng trực tiếp & Đặt hàng' : activeMeta.label}
      onQuickSearch={handleQuickSearch}
      toasts={toasts}
      onDismissToast={dismissToast}
      onNotify={notify}
    >
      {route === 'pos' ? (
        <StorefrontOrderPage
          sessionProducts={sessionProducts}
          onProductLoaded={recordProduct}
          sessionCustomers={sessionCustomers}
          onCustomerLoaded={recordCustomer}
          onNotify={notify}
          onOrderRecorded={recordOrder}
        />
      ) : route === 'dashboard' ? (
        <DashboardPage
          sessionOrders={sessionOrders}
          onOrderRecorded={recordOrder}
          onNavigatePos={() => setRoute('pos')}
        />
      ) : route === 'products' ? (
        <ProductsPage sessionProducts={sessionProducts} onProductLoaded={recordProduct} />
      ) : route === 'customers' ? (
        <CustomersPage sessionCustomers={sessionCustomers} onCustomerLoaded={recordCustomer} />
      ) : route === 'orders' ? (
        <OrdersPage
          sessionOrders={sessionOrders}
          onOrderRecorded={recordOrder}
          onNavigatePos={() => setRoute('pos')}
        />
      ) : (
        <ShippingPage onNotify={notify} />
      )}
    </AppShell>
  );
}

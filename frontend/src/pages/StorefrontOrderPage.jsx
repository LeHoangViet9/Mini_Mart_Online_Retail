import React, { useEffect, useMemo, useRef, useState } from 'react';
import { money, request, reasonMessage, reconciliationMessage } from '../api';
import { ErrorNotice } from '../components/ui/StateViews';
import { StatusBadge } from '../components/ui/StatusBadge';

function stockStatus(stock) {
  if (stock <= 0) return 'OUT_OF_STOCK';
  if (stock <= 10) return 'LOW_STOCK';
  return 'IN_STOCK';
}

export function StorefrontOrderPage({
  sessionProducts = [],
  onProductLoaded,
  sessionCustomers = [],
  onCustomerLoaded,
  onNotify,
  onOrderRecorded,
}) {
  const [defaultProduct, setDefaultProduct] = useState(null);
  const [loading, setLoading] = useState(true);
  const [productError, setProductError] = useState(null);
  const [reload, setReload] = useState(0);

  // POS product lookup & search
  const [quickProductId, setQuickProductId] = useState('');
  const [quickProductBusy, setQuickProductBusy] = useState(false);
  const [quickProductError, setQuickProductError] = useState(null);
  const [productSearch, setProductSearch] = useState('');
  const [cartNotice, setCartNotice] = useState(null);

  // POS customer lookup (on-demand only)
  const [customerBusy, setCustomerBusy] = useState(false);
  const [customerError, setCustomerError] = useState(null);

  // Order form & submission state (100% preserved contract)
  const [form, setForm] = useState({ customerId: '1', productId: '1', quantity: '1', address: '', zone: 'LOCAL' });
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [result, setResult] = useState(null);
  const [orderError, setOrderError] = useState(null);
  const [knownOrderId, setKnownOrderId] = useState(null);
  const [checking, setChecking] = useState(false);
  const checkingOrder = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setProductError(null);
    request('/products/1', { signal: controller.signal })
      .then((data) => {
        setDefaultProduct(data);
        onProductLoaded?.(data);
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setProductError(error);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload, onProductLoaded]);

  const catalogItems = useMemo(() => {
    const map = new Map();
    if (defaultProduct) map.set(defaultProduct.id, defaultProduct);
    for (const item of sessionProducts) {
      if (item?.id != null && !map.has(item.id)) map.set(item.id, item);
    }
    return Array.from(map.values());
  }, [defaultProduct, sessionProducts]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return catalogItems;
    return catalogItems.filter(
      (item) => item.name.toLowerCase().includes(q) || String(item.id).includes(q),
    );
  }, [catalogItems, productSearch]);

  const activeProductId = Number(form.productId);
  const activeProduct = catalogItems.find((p) => p.id === activeProductId) || null;
  const activeCustomer = sessionCustomers.find((c) => c.id === Number(form.customerId)) || null;

  function change(event) {
    setCartNotice(null);
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  function adjustQuantity(delta) {
    setForm((current) => {
      const next = Math.min(100, Math.max(1, (Number(current.quantity) || 1) + delta));
      return { ...current, quantity: String(next) };
    });
  }

  function selectProductForCart(item, forceReplace = false) {
    if (!item) return;
    if (form.productId && Number(form.productId) !== item.id && !forceReplace) {
      setCartNotice({
        targetProduct: item,
        message: `Backend hiện chỉ hỗ trợ 1 sản phẩm trong mỗi đơn hàng (đang chọn #${form.productId}). Hoàn tất đơn hiện tại hoặc thay thế bằng "${item.name}".`,
      });
      onNotify?.({
        type: 'warning',
        title: 'Giới hạn 1 sản phẩm/đơn',
        message: 'Backend chỉ hỗ trợ 1 productId trong mỗi đơn hàng.',
      });
      return;
    }
    setCartNotice(null);
    setForm((current) => ({ ...current, productId: String(item.id), quantity: current.quantity || '1' }));
  }

  function clearCartProduct() {
    setCartNotice(null);
    setForm((current) => ({ ...current, productId: '', quantity: '1' }));
  }

  async function handleQuickProductLookup(event) {
    event.preventDefault();
    const id = Number(quickProductId.trim());
    if (!Number.isSafeInteger(id) || id < 1) {
      setQuickProductError(new Error('Mã sản phẩm tra cứu phải là số nguyên dương.'));
      return;
    }
    setQuickProductBusy(true);
    setQuickProductError(null);
    try {
      const data = await request(`/products/${encodeURIComponent(id)}`);
      onProductLoaded?.(data);
      setQuickProductId('');
      onNotify?.({
        type: 'success',
        title: `Đã tải sản phẩm #${data.id}`,
        message: `${data.name} (${money(data.price)})`,
      });
    } catch (err) {
      setQuickProductError(err);
    } finally {
      setQuickProductBusy(false);
    }
  }

  async function handleCustomerLookup() {
    const id = Number(form.customerId);
    if (!Number.isSafeInteger(id) || id < 1) {
      setCustomerError(new Error('Mã khách hàng phải là số nguyên dương.'));
      return;
    }
    setCustomerBusy(true);
    setCustomerError(null);
    try {
      const data = await request(`/customers/${encodeURIComponent(id)}`);
      onCustomerLoaded?.(data);
      onNotify?.({
        type: 'info',
        title: `Khách hàng #${data.id}`,
        message: `${data.name} · Ví: ${money(data.balance)}`,
      });
    } catch (err) {
      setCustomerError(err);
    } finally {
      setCustomerBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || checkingOrder.current) return;
    if (!form.address.trim()) {
      setOrderError(new Error('Vui lòng nhập địa chỉ nhận hàng.'));
      return;
    }
    const numbers = ['customerId', 'productId', 'quantity'].map((key) => Number(form[key]));
    if (numbers.some((value) => !Number.isSafeInteger(value) || value < 1) || numbers[2] > 100) {
      setOrderError(new Error('Mã khách hàng, mã sản phẩm phải là số nguyên dương; số lượng từ 1 đến 100.'));
      return;
    }
    submitting.current = true;
    setBusy(true);
    setResult(null);
    setOrderError(null);
    setKnownOrderId(null);
    try {
      const data = await request('/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          customerId: numbers[0],
          productId: numbers[1],
          quantity: numbers[2],
          address: form.address.trim(),
        }),
      });
      setResult(data);
      setKnownOrderId(data.id);
      onOrderRecorded?.(data);
      setReload((value) => value + 1);
      onNotify?.({
        type: data.status === 'CONFIRMED' ? 'success' : 'warning',
        title: data.status === 'CONFIRMED' ? 'Đơn hàng đã xác nhận' : 'Đơn hàng bị hủy',
        message: `Mã đơn ${data.id}`,
      });
    } catch (error) {
      setOrderError(error);
      setKnownOrderId(error.orderId || null);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function checkOrder() {
    if (!knownOrderId || checkingOrder.current || submitting.current) return;
    checkingOrder.current = true;
    setChecking(true);
    setOrderError(null);
    try {
      const checked = await request(`/orders/${encodeURIComponent(knownOrderId)}`);
      setResult(checked);
      onOrderRecorded?.(checked);
      setReload((value) => value + 1);
    } catch (error) {
      setOrderError(error);
    } finally {
      checkingOrder.current = false;
      setChecking(false);
    }
  }

  const estimated =
    activeProduct && Number(form.quantity) >= 1 && Number(form.quantity) <= 100;

  return (
    <div className="page-container pos-page">
      <div className="dashboard-toolbar">
        <div>
          <span className="eyebrow">
            <i /> POINT OF SALE (POS)
          </span>
          <h1 className="dashboard-title">Bán hàng trực tiếp tại quầy</h1>
          <p className="dashboard-subtitle">
            Chọn sản phẩm, kiểm tra khách hàng và xác nhận đơn qua API Gateway (1 sản phẩm/đơn).
          </p>
        </div>
        <div className="toolbar-actions">
          <button className="btn btn-secondary" disabled={loading} onClick={() => setReload((value) => value + 1)}>
            ↻ {loading ? 'Đang tải…' : 'Tải lại'}
          </button>
        </div>
      </div>

      <div className="shop-grid pos-grid">
        {/* Khu vực bên trái: Danh sách & tra cứu sản phẩm */}
        <section className="product-section" aria-labelledby="product-title">
          <div className="surface-card pos-catalog-card">
            <div className="section-heading">
              <h2 id="product-title">Sản phẩm hôm nay</h2>
              <span className="nav-pill">{filteredProducts.length} sản phẩm</span>
            </div>

            <div className="pos-filter-row">
              <input
                type="search"
                aria-label="Tìm kiếm sản phẩm POS"
                placeholder="Tìm theo tên hoặc mã sản phẩm…"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
              />
              <form className="inline-lookup-form" noValidate onSubmit={handleQuickProductLookup}>
                <input
                  type="number"
                  min="1"
                  step="1"
                  aria-label="Nạp nhanh sản phẩm theo ID"
                  placeholder="Nạp mã SP (vd: 1)"
                  value={quickProductId}
                  onChange={(e) => setQuickProductId(e.target.value)}
                />
                <button type="submit" className="btn btn-secondary" disabled={quickProductBusy}>
                  {quickProductBusy ? 'Đang nạp…' : '+ Nạp SP'}
                </button>
              </form>
            </div>

            {quickProductError && <ErrorNotice error={quickProductError} />}

            {cartNotice && (
              <div className="notice warning" role="status">
                <strong>Giới hạn giỏ hàng:</strong> {cartNotice.message}
                <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => selectProductForCart(cartNotice.targetProduct, true)}
                  >
                    Thay bằng {cartNotice.targetProduct.name}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setCartNotice(null)}>
                    Giữ nguyên
                  </button>
                </div>
              </div>
            )}

            {loading ? (
              <div className="product-placeholder" role="status">
                <span className="spinner" />
                Đang tải sản phẩm…
              </div>
            ) : productError && catalogItems.length === 0 ? (
              <ErrorNotice error={productError} />
            ) : (
              <div className="pos-product-grid">
                {filteredProducts.map((item) => {
                  const isSelected = Number(form.productId) === item.id;
                  return (
                    <article key={item.id} className={`product-card pos-product-item ${isSelected ? 'selected' : ''}`}>
                      <div className="product-art pos-product-art">
                        <span className="stock-label">{item.stock > 0 ? '● Còn hàng' : 'Hết hàng'}</span>
                        <svg viewBox="0 0 320 240" role="img" aria-label="Minh họa túi hàng MiniMart">
                          <ellipse cx="160" cy="215" rx="86" ry="12" fill="#d2ddc4" />
                          <path d="M116 91V65c0-59 88-59 88 0v26" fill="none" stroke="#38644d" strokeWidth="9" />
                          <path d="M92 77h136l15 133H77z" fill="#e4c799" />
                          <path d="M92 77h136l-14 133H92z" fill="#f0d8ac" />
                          <path d="M92 77h136l-11 16H102z" fill="#d9b780" />
                          <rect x="115" y="118" width="85" height="64" rx="8" fill="#175e43" />
                          <text x="157" y="163" textAnchor="middle" fill="#fff9eb" fontSize="46" fontFamily="sans-serif" fontWeight="700">
                            m.
                          </text>
                        </svg>
                      </div>
                      <div className="product-info">
                        <div className="result-header-row">
                          <span className="eyebrow muted">SẢN PHẨM #{item.id}</span>
                          <StatusBadge status={stockStatus(item.stock)} />
                        </div>
                        <h3>{item.name}</h3>
                        <div className="price-row">
                          <strong>{money(item.price)}</strong>
                          <span>/ sản phẩm</span>
                        </div>
                        <div className="stock-row">
                          <span>Tồn kho hiện tại</span>
                          <strong>{item.stock.toLocaleString('vi-VN')} sản phẩm</strong>
                        </div>
                        <div className="pos-card-actions">
                          <button
                            type="button"
                            className={`btn ${isSelected ? 'btn-secondary' : 'btn-primary'}`}
                            style={{ width: '100%' }}
                            onClick={() => selectProductForCart(item)}
                          >
                            {isSelected ? '✓ Đang trong giỏ' : 'Chọn vào giỏ'}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          <div className="how-it-works">
            <h3>Quy trình xử lý Backend (6 bước)</h3>
            <ol>
              <li><span>01</span>Tạo đơn PENDING</li>
              <li><span>02</span>Giữ kho &amp; trừ ví</li>
              <li><span>03</span>Giao hàng / Hoàn tiền</li>
            </ol>
          </div>
        </section>

        {/* Khu vực bên phải: Giỏ hàng & Thanh toán POS */}
        <section className="order-card" id="order" aria-labelledby="order-title">
          <div className="order-heading">
            <span className="eyebrow muted">GIỎ HÀNG &amp; THANH TOÁN (1 MẶT HÀNG / ĐƠN)</span>
            <h2 id="order-title">Đặt hàng của bạn</h2>
            <p>Thông tin có dấu * là bắt buộc. Nghiệp vụ trừ kho &amp; ví do Backend thực hiện.</p>
          </div>

          <form onSubmit={submit} aria-busy={busy}>
            <fieldset disabled={busy || checking}>
              {/* Tóm tắt sản phẩm trong giỏ */}
              <div className="pos-cart-item">
                <div className="pos-cart-item-info">
                  <strong>{activeProduct ? `#${activeProduct.id} · ${activeProduct.name}` : `Sản phẩm #${form.productId || '—'}`}</strong>
                  <small>
                    {activeProduct
                      ? `${money(activeProduct.price)} / sp · Tồn: ${activeProduct.stock.toLocaleString('vi-VN')}`
                      : 'Nhập mã sản phẩm hợp lệ bên dưới'}
                  </small>
                </div>
                <div className="pos-qty-stepper">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label="Giảm số lượng"
                    disabled={Number(form.quantity) <= 1}
                    onClick={() => adjustQuantity(-1)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label="Tăng số lượng"
                    disabled={Number(form.quantity) >= 100}
                    onClick={() => adjustQuantity(1)}
                  >
                    +
                  </button>
                  {form.productId && (
                    <button
                      type="button"
                      className="text-button"
                      aria-label="Xóa sản phẩm khỏi giỏ"
                      onClick={clearCartProduct}
                    >
                      Xóa
                    </button>
                  )}
                </div>
              </div>

              <div className="form-row">
                <label>
                  Mã khách hàng *
                  <div className="inline-lookup-form" style={{ marginTop: 6, marginBottom: 0 }}>
                    <input
                      name="customerId"
                      type="number"
                      min="1"
                      max="9007199254740991"
                      step="1"
                      required
                      style={{ marginTop: 0 }}
                      value={form.customerId}
                      onChange={change}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={customerBusy}
                      onClick={handleCustomerLookup}
                    >
                      {customerBusy ? 'Đang tra…' : 'Kiểm tra ví'}
                    </button>
                  </div>
                  <small>Tài khoản demo: 1</small>
                </label>

                <label>
                  Mã sản phẩm *
                  <input
                    name="productId"
                    type="number"
                    min="1"
                    max="9007199254740991"
                    step="1"
                    required
                    value={form.productId}
                    onChange={change}
                  />
                  <small>Sản phẩm đang giới thiệu: 1</small>
                </label>
              </div>

              {customerError && <ErrorNotice error={customerError} />}
              {activeCustomer && (
                <div className="pos-customer-chip">
                  <span>
                    Khách hàng: <strong>{activeCustomer.name}</strong> (#{activeCustomer.id})
                  </span>
                  <span>
                    Số dư ví: <strong>{money(activeCustomer.balance)}</strong>
                  </span>
                </div>
              )}

              <label>
                Số lượng *
                <input
                  name="quantity"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  required
                  value={form.quantity}
                  onChange={change}
                />
                <small>Từ 1 đến 100 sản phẩm mỗi đơn</small>
              </label>

              <label>
                Địa chỉ nhận hàng *
                <textarea
                  name="address"
                  autoComplete="street-address"
                  maxLength="300"
                  required
                  rows="3"
                  placeholder="Số nhà, tên đường, phường/xã, tỉnh/thành phố"
                  value={form.address}
                  onChange={change}
                />
              </label>

              <label>
                Khu vực giao hàng *
                <select name="zone" value={form.zone} onChange={change}>
                  <option value="LOCAL">Nội vùng (LOCAL)</option>
                  <option value="OUTSIDE">Ngoài vùng (OUTSIDE)</option>
                </select>
              </label>

              <p className="delivery-note">
                Ngoài vùng có thể bị từ chối tùy cấu hình giao hàng. Kết quả và trạng thái hoàn tiền sẽ hiển thị bên dưới.
              </p>

              <div className="estimate">
                <span>Tạm tính</span>
                <strong>{estimated ? money(activeProduct.price * Number(form.quantity)) : 'Theo sản phẩm đã chọn'}</strong>
              </div>
              <p className="estimate-note">Số tiền chính thức được xác nhận khi tạo đơn.</p>

              <button className="submit-button" type="submit" disabled={busy || checking}>
                {busy ? 'Đang xử lý đơn hàng…' : 'Đặt hàng'}
                <span aria-hidden="true">{busy ? '◌' : '→'}</span>
              </button>
            </fieldset>
          </form>

          <div className="results" aria-live="polite" aria-atomic="true">
            {busy && <p role="status">Đang gửi yêu cầu đặt hàng, vui lòng chờ kết quả từ backend…</p>}
            {checking && <p role="status">Đang kiểm tra đơn hàng…</p>}
            {orderError && <ErrorNotice error={orderError} />}
            {result && (
              <div className={`notice ${result.status === 'CONFIRMED' ? 'success' : 'warning'}`}>
                <div className="result-header-row">
                  <strong>
                    {result.status === 'CONFIRMED'
                      ? 'Đặt hàng thành công'
                      : result.status === 'CANCELLED'
                        ? 'Đơn hàng đã bị hủy'
                        : 'Đơn hàng cần đối soát'}
                  </strong>
                  <StatusBadge status={result.status} />
                </div>
                {result.status === 'PENDING' && <p>{reconciliationMessage}</p>}
                <dl>
                  <dt>Trạng thái</dt>
                  <dd>{result.status}</dd>
                  <dt>Mã đơn</dt>
                  <dd>{result.id}</dd>
                  <dt>Số tiền</dt>
                  <dd>{typeof result.amount === 'number' ? money(result.amount) : 'Chưa được cung cấp'}</dd>
                  <dt>Hoàn tiền (refunded)</dt>
                  <dd>
                    {result.refunded === true
                      ? 'Đã hoàn tiền (true)'
                      : result.refunded === false
                        ? 'Không (false)'
                        : 'Chưa được cung cấp'}
                  </dd>
                  {result.status === 'CANCELLED' && (
                    <>
                      <dt>Lý do (reason)</dt>
                      <dd>
                        {result.reason
                          ? `${reasonMessage(result.reason) || ''} (${result.reason})`
                          : 'Backend chưa cung cấp lý do hủy.'}
                      </dd>
                    </>
                  )}
                  {result.traceId && (
                    <>
                      <dt>Mã tra cứu</dt>
                      <dd>{result.traceId}</dd>
                    </>
                  )}
                </dl>
              </div>
            )}
          </div>

          {knownOrderId && (
            <div className="order-lookup">
              <p>Mã đơn đã nhận: {knownOrderId}</p>
              <button className="text-button" type="button" disabled={busy || checking} onClick={checkOrder}>
                Kiểm tra đơn hàng
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

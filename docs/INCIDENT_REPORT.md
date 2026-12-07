# Incident Root Cause Analysis — MiniMart

> **Phạm vi bằng chứng:** Báo cáo sử dụng dữ liệu và log đã được xác minh từ:
> 1. Bảng `orders` trên PostgreSQL Production (`<EC2_PUBLIC_IP>`) sau khi migrate từ Production cũ (đã ẩn danh các mã định danh giao dịch và số liệu khách hàng thật).
> 2. Container log ECS JSON của `minimart-order-service-1` trên EC2 Production.
> 3. Chuỗi log ECS JSON đầy đủ xuyên 5 ứng dụng từ lần chạy kiểm chứng cục bộ ([BAO_CAO_VA_KICH_BAN_DEMO.md](BAO_CAO_VA_KICH_BAN_DEMO.md)).
>
> **Giới hạn:** Trên EC2 Production hiện tại (`t3.small`, 1.9 GiB RAM), cụm EFK (Elasticsearch + Kibana + Fluentd) **chưa được triển khai** đồng thời cùng 7 container Production và cụm Monitoring để tránh OOM (`ExitCode 137`), do đó bằng chứng chuỗi log đa service được đối chiếu từ log ECS JSON cục bộ kết hợp với bản ghi thật đã ẩn danh trong PostgreSQL Production.

---

## 1. Incident Summary

- **Sự cố chính (Controlled Business Rejection):** Yêu cầu đặt hàng có vùng giao `OUTSIDE` bị `shipping-service` từ chối có kiểm soát (`OUTSIDE_DELIVERY_ZONE`), khiến `order-service` phải thực hiện luồng bù trừ (hoàn ví ở `customer-service`, trả tồn kho ở `catalog-service`) và kết đơn ở trạng thái `CANCELLED` (`refunded=true`).
- **Sự cố phụ ghi nhận trực tiếp trên Production:** Một request đặt hàng không hợp lệ (`<REDACTED_CUSTOMER_ID>`, `<REDACTED_PRODUCT_ID>`) bị từ chối ở bước giữ tồn kho (`BUSINESS_REJECTED`, `status=CANCELLED`, `refunded=false`).

## 2. Impact

- **Nghiệp vụ:** Không mất tiền khách hàng và không lệch tồn kho. Với sự cố `OUTSIDE_DELIVERY_ZONE`, ví khách hàng được hoàn đủ `<REDACTED_AMOUNT>` và tồn kho được cộng trả lại.
- **Hệ thống:** Không gây gián đoạn dịch vụ; API vẫn trả về `HTTP 200` (cho `OUTSIDE_DELIVERY_ZONE`) hoặc `HTTP 409` (cho `BUSINESS_REJECTED`), các container Production vẫn hoạt động bình thường.
- **Bản ghi đại diện trong `minimart_order_db.orders` (đã ẩn danh):**
  - `<REDACTED_ORDER_ID_1>` (`OUTSIDE`, `CANCELLED`, `refunded=true`, `reason=OUTSIDE_DELIVERY_ZONE`, `trace_id=<REDACTED_TRACE_ID_1>`)
  - `<REDACTED_ORDER_ID_2>` (`OUTSIDE`, `CANCELLED`, `refunded=true`, `reason=OUTSIDE_DELIVERY_ZONE`, `trace_id=<REDACTED_TRACE_ID_2>`)
  - `<REDACTED_ORDER_ID_3>` (`LOCAL`, `CANCELLED`, `refunded=false`, `reason=BUSINESS_REJECTED`, `trace_id=<REDACTED_TRACE_ID_3>`)

## 3. Timeline

Chuỗi thời gian chi tiết của sự cố `OUTSIDE_DELIVERY_ZONE` (`trace.id = <REDACTED_TRACE_ID_SMOKE>`, UTC):

| Timestamp (UTC) | Service | Mức log | Sự kiện |
|---|---|---|---|
| `04:10:13.838954700` | `gateway` | `DEBUG` | Nhận `POST /api/orders`, gắn `trace.id` |
| `04:10:13.848956000` | `order-service` | `INFO` | Tạo đơn `PENDING` (`orderId=<REDACTED_ORDER_ID_SMOKE>`) |
| `04:10:13.863949400` | `catalog-service` | `INFO` | `Inventory reserved` |
| `04:10:13.905951400` | `customer-service` | `INFO` | `Wallet debited`, `amount=<REDACTED_AMOUNT>` |
| `04:10:13.927949700` | `shipping-service` | `WARN` | `Shipping rejected ... reason=OUTSIDE_DELIVERY_ZONE` (**Nguyên nhân gốc**) |
| `04:10:13.945949600` | `order-service` | `WARN` | `Order cancellation caused by shipping rejection` kèm `error.type` (**Hậu quả**) |
| `04:10:13.978950100` | `customer-service` | `INFO` | `Wallet refunded` |

- **Độ trễ giữa nguyên nhân gốc và hậu quả:** `17.9999 ms` (~`18 ms`).

## 4. Affected Services

- `gateway` (định tuyến và khởi tạo/truyền `X-Trace-Id`)
- `order-service` (điều phối saga đồng bộ 6 bước, xử lý ngoại lệ HTTP 422 và ghi trạng thái `CANCELLED`)
- `catalog-service` (giữ và hoàn trả tồn kho)
- `customer-service` (trừ và hoàn tiền ví)
- `shipping-service` (kiểm tra cờ `rejectOutsideZone` và phát sinh từ chối HTTP 422)

## 5. Trace ID

- Trace ID chuỗi log ECS đầy đủ 5 thành phần (smoke test): `<REDACTED_TRACE_ID_SMOKE>`
- Trace ID các đơn `OUTSIDE_DELIVERY_ZONE` trong DB Production: `<REDACTED_TRACE_ID_1>`, `<REDACTED_TRACE_ID_2>`
- Trace ID đơn `BUSINESS_REJECTED` ghi nhận trên `minimart-order-service-1`: `<REDACTED_TRACE_ID_3>`

## 6. Log từ từng service liên quan

**`shipping-service` (WARN — Nguyên nhân gốc, không kèm exception):**
```json
{"@timestamp":"2026-11-20T04:10:13.927949700Z","service":{"name":"shipping-service"},"log":{"level":"WARN"},"message":"Shipping rejected orderId=<REDACTED_ORDER_ID_SMOKE> reason=OUTSIDE_DELIVERY_ZONE","trace":{"id":"<REDACTED_TRACE_ID_SMOKE>"}}
```

**`order-service` (WARN — Hậu quả kéo theo, có `error.type`):**
```json
{"@timestamp":"2026-11-20T04:10:13.945949600Z","service":{"name":"order-service"},"log":{"level":"WARN"},"message":"Order cancellation caused by shipping rejection orderId=<REDACTED_ORDER_ID_SMOKE>","error":{"type":"org.springframework.web.client.HttpClientErrorException$UnprocessableEntity"},"trace":{"id":"<REDACTED_TRACE_ID_SMOKE>"}}
```

**`order-service` trên Production (`minimart-order-service-1`, cấu trúc ECS JSON thực tế đã ẩn danh ID):**
```json
{"@timestamp":"<REDACTED_TIMESTAMP>","log":{"level":"INFO","logger":"vn.minimart.OrderController"},"process":{"pid":1,"thread":{"name":"http-nio-8080-exec-3"}},"service":{"name":"order-service","version":"0.1.0","node":{}},"message":"Order PENDING orderId=<REDACTED_ORDER_ID_3>","trace":{"id":"<REDACTED_TRACE_ID_3>"},"ecs":{"version":"8.11"}}
```

## 7. Root Cause

- **Nguyên nhân gốc** là ở `shipping-service`: cờ `rejectOutsideZone=true` trong bảng `shipping_settings` kết hợp với địa chỉ có `zone=OUTSIDE` khiến `ShippingService.create()` chủ động từ chối lập phiếu giao và trả về `HTTP 422 Unprocessable Entity` (`OUTSIDE_DELIVERY_ZONE`).
- Dòng `WARN` có `error.type` ở `order-service` **không phải nguyên nhân gốc**, mà là hậu quả tất yếu khi `OrderService` nhận mã lỗi `422` từ lời gọi HTTP sang `shipping-service`.

## 8. Contributing Factors

- Giao tiếp giữa các service sử dụng mô hình điều phối đồng bộ qua HTTP (`RestClient`); khi bước 4 thất bại, bước 1–3 đã commit cục bộ nên bắt buộc phải thực hiện hoàn tiền (`customer.refund`) và trả kho (`catalog.release`).
- Cờ `rejectOutsideZone` được bật phục vụ kịch bản kiểm thử/demo nghiệp vụ.

## 9. Corrective Actions

- `OrderService` đã tự động thực hiện bù trừ: gọi `customer.refund(id)` và `catalog.release(id)`, sau đó cập nhật đơn sang `CANCELLED`, `refunded=true`.
- Đối với kiểm thử/demo, sau khi kiểm tra xong kịch bản từ chối cần đặt lại `PUT /api/shipping/rejection` với `{"rejectOutsideZone":false}` để không ảnh hưởng các đơn hợp lệ.

## 10. Preventive Actions

- Chuẩn hóa log ECS JSON và truyền `X-Trace-Id` xuyên suốt 5 thành phần qua `TraceFilter` và `MDC.putCloseable("trace.id", ...)`, giúp phân biệt ngay log nguyên nhân gốc (`WARN` không exception ở `shipping-service`) với log hậu quả (`WARN` kèm `error.type` ở `order-service`).
- Khi triển khai EFK tập trung, cần chạy trên host >= 4 GiB RAM (hoặc tách EFK sang node riêng) để lưu giữ và truy vấn toàn bộ log theo `trace.id` trên Kibana mà không bị giới hạn bởi vòng quay log container cục bộ.

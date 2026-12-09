# Kịch bản Demo Trực Tiếp MiniMart DevOps (7–10 phút)

> **Lưu ý quan trọng khi demo:**
> - **Không tạo đơn hàng thử nghiệm (POST)** trên dữ liệu Production nếu không có kế hoạch hoàn tác; chỉ dùng `GET` để chứng minh hệ thống sống và bảo toàn dữ liệu thật.
> - **Không mở lộ** `deploy/.env.prod`, mật khẩu DB, mật khẩu Grafana, hoặc file `.pem`.
> - Chuẩn bị sẵn 2 cửa sổ trước khi bắt đầu: (1) Trình duyệt mở sẵn các tab, (2) PowerShell đã mở SSH tunnel tới Prometheus & Grafana.

---

## Chuẩn bị trước buổi demo (chạy trên Windows PowerShell)

Mở 1 cửa sổ PowerShell giữ SSH port forwarding cho Prometheus (`9090`) và Grafana (`3000`), cộng thêm terminal SSH vào EC2 mới:

```powershell
ssh -i "<PATH_TO_PEM>" -L 3000:127.0.0.1:3000 -L 9090:127.0.0.1:9090 <SSH_USER>@<EC2_PUBLIC_IP>
```

---

## Lịch trình 8:30–10:00 phút (bản đầy đủ)

### 0:00–1:00 — Giới thiệu kiến trúc
- **Màn hình:** Mở `docs/architecture/ARCHITECTURE.md` trên GitHub hoặc IDE.
- **Lời dẫn:** *"MiniMart là hệ thống bán lẻ gồm 1 Frontend Nginx, 1 API Gateway và 4 microservice Spring Boot (Catalog, Customer, Order, Shipping) dùng 4 database PostgreSQL tách biệt hoàn toàn. Traffic công khai đi qua Cloudflare Quick Tunnel tới `127.0.0.1:8080`, toàn bộ tầng backend nằm trong mạng Docker `internal: true`."*
- **Fallback:** Nếu Mermaid không render trên editor, mở trực tiếp file trên GitHub web.

### 1:00–2:00 — CI/CD và GHCR
- **Màn hình:** Mở trang **Actions** và **Packages** (GHCR) của repository trên GitHub.
- **Lời dẫn:** *"Khi có push lên `main`, GitHub Actions chạy `mvn clean verify`, kiểm thử/build frontend và smoke flow local với H2. Nếu job verify thành công, job publish đẩy 6 image ứng dụng cùng image PostgreSQL và Fluentd lên GHCR, gắn tag theo 7 ký tự commit SHA."* Chỉ nêu trạng thái xanh/tag production nếu quan sát trực tiếp được trong buổi demo.
- **Kết quả mong đợi:** Workflow và các package/tag hiện có trên GitHub; nếu chưa xác minh được, chỉ giải thích cấu hình trong workflow.
- **Fallback:** Mở trực tiếp file `.github/workflows/ci.yml` để giải thích các bước `verify` và `publish`.

### 2:00–3:30 — Production Application (qua HTTPS công khai)
- **Màn hình:** Trình duyệt mở `<CLOUDFLARE_TUNNEL_URL>` và PowerShell chạy lệnh `curl`:
  ```powershell
  curl.exe -s <CLOUDFLARE_TUNNEL_URL>/healthz
  curl.exe -s <CLOUDFLARE_TUNNEL_URL>/api/products/1
  curl.exe -s <CLOUDFLARE_TUNNEL_URL>/api/customers/1
  curl.exe -s <CLOUDFLARE_TUNNEL_URL>/api/orders/<REDACTED_ORDER_ID>
  ```
- **Lời dẫn:** *"Hệ thống công khai qua HTTPS Cloudflare Quick Tunnel. Dữ liệu thật đã được migrate từ EC2 cũ sang EC2 mới, các API sản phẩm, khách hàng và đơn hàng lịch sử đều truy vấn được với HTTP 200."*
- **Fallback:** Nếu Cloudflare Quick Tunnel vừa bị reset URL, chạy trên EC2: `sudo journalctl -u cloudflared-minimart -n 20 --no-pager` để lấy URL mới.

### 3:30–4:30 — Docker và Database trên EC2 mới
- **Màn hình:** Terminal SSH trên `<SSH_USER>@<EC2_PUBLIC_IP>`.
- **Câu lệnh:**
  ```bash
  docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
  PG_CTR=$(docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml ps -q postgres)
  docker exec "$PG_CTR" psql -U minimart_admin -d minimart_order_db -c "SELECT count(*) FROM orders;"
  ```
- **Lời dẫn:** *"Trên EC2 mới có 7 container ứng dụng/DB và 3 container giám sát. Chỉ cổng `8080`, `3000`, `9090` bind `127.0.0.1`; PostgreSQL `5432` không mở ra ngoài. Mỗi service dùng một database và role riêng."*

### 4:30–5:45 — Prometheus và Grafana
- **Màn hình:** Trình duyệt mở `http://127.0.0.1:9090/targets` và `http://127.0.0.1:3000`.
- **Lời dẫn:** *"Prometheus được cấu hình scrape `/actuator/prometheus` của Gateway, 4 microservice và `node-exporter`. Nếu trang Targets hiện đủ `UP`, chỉ ra trạng thái đang thấy; Grafana có dashboard `MiniMart Service Overview` với 7 panel về HTTP request rate, 5xx ratio, latency p95/p99, JVM heap, host CPU, host memory và scrape health. Chỉ mô tả số liệu đang hiển thị."*
- **Fallback:** Nếu `http://127.0.0.1:3000` không vào được, kiểm tra lại cửa sổ SSH tunnel `-L 3000:127.0.0.1:3000` đã mở chưa.

### 5:45–7:30 — ECS JSON Logging, EFK và Trace ID Correlation
- **Màn hình:** Terminal SSH trên `<EC2_PUBLIC_IP>`:
  ```bash
  docker logs --tail 5 minimart-order-service-1
  curl -s -D - -o /dev/null -H "X-Trace-Id: <SYNTHETIC_32_HEX_TRACE_ID>" http://127.0.0.1:8080/api/products/1 | grep -i x-trace-id
  free -h
  ```
- **Lời dẫn:** *"Năm ứng dụng Spring Boot ghi ECS JSON ra stdout; `TraceFilter` nhận/tạo `X-Trace-Id` và ghi giá trị tương ứng vào `trace.id` để đối chiếu log. Đây là correlation ID, không phải OpenTelemetry distributed tracing. Có thể xem log bằng `docker logs`. Overlay Fluentd, Elasticsearch và Kibana đã cấu hình nhưng hiện chưa chạy trên Production; vì vậy phần này trình bày cấu hình và giới hạn đã ghi nhận, không demo truy vấn Kibana như thể đang hoạt động."*

### 7:30–8:30 — Incident Root Cause Analysis
- **Màn hình:** Mở `docs/INCIDENT_REPORT.md` và đối chiếu cấu trúc log `WARN` của `shipping-service` và `order-service`.
- **Lời dẫn:** *"Khi phân tích sự cố hủy đơn `OUTSIDE_DELIVERY_ZONE`, cùng một `trace.id` xuất hiện từ Gateway đến Order, Catalog, Customer và Shipping. Dòng `WARN` không exception ở `shipping-service` là nguyên nhân gốc, còn dòng `WARN` kèm `HttpClientErrorException$UnprocessableEntity` ở `order-service` sau đó ~`18 ms` là hậu quả, kích hoạt hoàn ví và trả kho thành công."*

### 8:30–9:30 — Tổng kết
- **Lời dẫn:** Tóm tắt 4 điểm theo bằng chứng đã quan sát: (1) Docker Compose production tham chiếu image GHCR, (2) CI verify/publish workflow, (3) Prometheus/Grafana và trạng thái target đang hiển thị, (4) ECS JSON logs cùng `trace.id` correlation và RCA. Nêu rõ EFK chưa chạy trên Production.

---

## Phương án rút gọn 7 phút (nếu cần)
- Rút gọn phần **1:00–2:00** (chỉ mở Actions xanh + giải thích nhanh 7 image) xuống **30 giây**.
- Gộp phần **3:30–4:30** (`docker ps`) và **5:45–7:30** (`docker logs` ECS JSON + `free -h`) thành một lần thao tác trên terminal SSH để tiết kiệm thời gian chuyển cửa sổ.

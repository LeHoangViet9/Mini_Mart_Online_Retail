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
- **Lời dẫn:** *"Mỗi lần push lên `main`, GitHub Actions chạy `mvn clean verify`, `npm test`, `npm run build` và `smoke.py --local` với H2. Khi xanh, job `publish` build 7 image và gắn tag theo 7 ký tự commit SHA — hiện Production đang chạy tag `ec1dd9a`."*
- **Kết quả mong đợi:** Thấy workflow xanh và 7 image tag `ec1dd9a` trên GHCR.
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
- **Lời dẫn:** *"Prometheus scrape `/actuator/prometheus` của Gateway, 4 microservice và `node-exporter` — tất cả **7/7 targets đều `UP`**. Trên Grafana, dashboard `MiniMart Service Overview` hiển thị 7 biểu đồ với số liệu thật: HTTP request rate, 5xx ratio, latency p95/p99, JVM heap, host CPU, host memory và scrape health."*
- **Fallback:** Nếu `http://127.0.0.1:3000` không vào được, kiểm tra lại cửa sổ SSH tunnel `-L 3000:127.0.0.1:3000` đã mở chưa.

### 5:45–7:30 — ECS JSON Logging, EFK và Trace ID Correlation
- **Màn hình:** Terminal SSH trên `<EC2_PUBLIC_IP>`:
  ```bash
  docker logs --tail 5 minimart-order-service-1
  curl -s -D - -o /dev/null -H "X-Trace-Id: <SYNTHETIC_32_HEX_TRACE_ID>" http://127.0.0.1:8080/api/products/1 | grep -i x-trace-id
  free -h
  ```
- **Lời dẫn:** *"Tất cả 5 ứng dụng Spring Boot ghi log chuẩn ECS JSON (`@timestamp`, `service.name`, `log.level`, `trace.id`). Gateway nhận/tạo `X-Trace-Id` và truyền xuyên suốt các service qua HTTP header và `MDC`. Cấu hình EFK (`deploy/logging.prod.yml` + `deploy/fluentd/`) đã được chuẩn bị sẵn, tuy nhiên chưa triển khai trên EC2 Production (`t3.small` 1.9 GiB RAM) vì 7 container Production + Monitoring đã sử dụng ~1.2–1.3 GiB RAM và ~861–983 MiB Swap; việc bật thêm Elasticsearch + Kibana + Fluentd sẽ gây OOM, nên nhóm giữ ổn định Production và đề xuất tách EFK sang node >= 4 GiB RAM."*

### 7:30–8:30 — Incident Root Cause Analysis
- **Màn hình:** Mở `docs/INCIDENT_REPORT.md` và đối chiếu cấu trúc log `WARN` của `shipping-service` và `order-service`.
- **Lời dẫn:** *"Khi phân tích sự cố hủy đơn `OUTSIDE_DELIVERY_ZONE`, cùng một `trace.id` xuất hiện từ Gateway đến Order, Catalog, Customer và Shipping. Dòng `WARN` không exception ở `shipping-service` là nguyên nhân gốc, còn dòng `WARN` kèm `HttpClientErrorException$UnprocessableEntity` ở `order-service` sau đó ~`18 ms` là hậu quả, kích hoạt hoàn ví và trả kho thành công."*

### 8:30–9:30 — Tổng kết
- **Lời dẫn:** Tóm tắt 4 điểm: (1) Blue-green migration an toàn giữ nguyên 100% dữ liệu thật và rollback sẵn sàng trên EC2 cũ, (2) CI/CD + GHCR tag `ec1dd9a`, (3) Monitoring Prometheus + Grafana 7/7 targets `UP` qua SSH tunnel bảo mật, (4) ECS JSON logging + `trace.id` + Incident RCA hoàn chỉnh.

---

## Phương án rút gọn 7 phút (nếu cần)
- Rút gọn phần **1:00–2:00** (chỉ mở Actions xanh + giải thích nhanh 7 image) xuống **30 giây**.
- Gộp phần **3:30–4:30** (`docker ps`) và **5:45–7:30** (`docker logs` ECS JSON + `free -h`) thành một lần thao tác trên terminal SSH để tiết kiệm thời gian chuyển cửa sổ.

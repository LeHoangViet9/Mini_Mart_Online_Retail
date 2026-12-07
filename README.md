# MiniMart Online Retail

Hệ thống bán hàng trực tuyến thu nhỏ theo kiến trúc Microservices, triển khai hoàn chỉnh quy trình DevOps: đóng gói Docker, CI/CD GitHub Actions, GHCR, Blue-Green Migration lên AWS EC2, Cloudflare Quick Tunnel HTTPS, giám sát Prometheus/Grafana và log chuẩn ECS JSON truy vết bằng `trace.id`.

- **Public HTTPS URL (Cloudflare Quick Tunnel):** `<CLOUDFLARE_TUNNEL_URL>`
- **Production EC2:** `<EC2_PUBLIC_IP>` (`Ubuntu 24.04 LTS`, `t3.small`, 2 vCPU, 2 GiB RAM, 2 GiB Swap)
- **Commit Production:** `ec1dd9a` (nhánh `main`)
- **Tài liệu liên quan:**
  - Sơ đồ kiến trúc: [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md)
  - Quy tắc nghiệp vụ: [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md)
  - Báo cáo sự cố (RCA): [docs/INCIDENT_REPORT.md](docs/INCIDENT_REPORT.md)
  - Kịch bản demo trực tiếp 7–10 phút: [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md)
  - Báo cáo & kịch bản mẫu: [docs/BAO_CAO_VA_KICH_BAN_DEMO.md](docs/BAO_CAO_VA_KICH_BAN_DEMO.md)
  - Kiểm thử backend Phase 1: [docs/PHASE1_VALIDATION.md](docs/PHASE1_VALIDATION.md)
  - Kiểm thử frontend: [docs/FRONTEND_VALIDATION.md](docs/FRONTEND_VALIDATION.md)
  - Hướng dẫn Monitoring: [docs/MONITORING.md](docs/MONITORING.md)
  - Hướng dẫn Logging / EFK: [docs/LOGGING.md](docs/LOGGING.md)

---

## System Architecture

Chi tiết đầy đủ xem tại [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md).

```mermaid
flowchart LR
    User["Internet / User Browser"] -->|"HTTPS (<CLOUDFLARE_TUNNEL_URL>)"| CF["Cloudflare Quick Tunnel"]

    subgraph ec2["AWS EC2 Production (Loopback & Internal Only)"]
        CF -->|"HTTP 127.0.0.1:8080"| Frontend["Nginx Frontend"]
        subgraph edge["minimart_edge"]
            Frontend -->|"/api/**"| Gateway["API Gateway (:8080)"]
        end
        subgraph backend["minimart_backend (internal: true)"]
            Gateway -->|"X-Trace-Id"| Catalog["Catalog Service"]
            Gateway -->|"X-Trace-Id"| Customer["Customer Service"]
            Gateway -->|"X-Trace-Id"| Order["Order Service"]
            Gateway -->|"X-Trace-Id"| Shipping["Shipping Service"]
            Order -->|"Reserve/Release"| Catalog
            Order -->|"Debit/Refund"| Customer
            Order -->|"Create Shipment"| Shipping
            PG[("PostgreSQL 17.7")]
            Catalog --- DB1[("minimart_catalog_db")]
            Customer --- DB2[("minimart_customer_db")]
            Order --- DB3[("minimart_order_db")]
            Shipping --- DB4[("minimart_shipping_db")]
            PG --- DB1
            PG --- DB2
            PG --- DB3
            PG --- DB4
        end
        subgraph monitoring["minimart_monitoring (Active - SSH Tunnel)"]
            Prom["Prometheus (127.0.0.1:9090)"]
            Graf["Grafana (127.0.0.1:3000)"]
            NodeExp["Node Exporter (:9100)"]
            Graf --> Prom
            Prom --> NodeExp
        end
        Prom -->|"/actuator/prometheus"| Gateway
        Prom -->|"/actuator/prometheus"| Catalog
        Prom -->|"/actuator/prometheus"| Customer
        Prom -->|"/actuator/prometheus"| Order
        Prom -->|"/actuator/prometheus"| Shipping
        subgraph logging["EFK (Configured - Not Deployed on Production)"]
            ECS["ECS JSON stdout (trace.id)"]
            Fluentd["Fluentd Forwarder"] -.-> ES[("Elasticsearch")] -.-> Kibana["Kibana (127.0.0.1:5601)"]
            ECS -.->|"deferred (RAM limit)"| Fluentd
        end
    end
```

---

## 1. Mục tiêu & Kiến trúc hệ thống

- **Mục tiêu nghiệp vụ:** Mô phỏng luồng đặt hàng 6 bước xuyên nhiều microservice, có cơ chế bù trừ hoàn tiền/trả kho khi bị từ chối vận chuyển.
- **Mục tiêu kỹ thuật:** Vận hành an toàn trên Production (không mở cổng DB/service ra Internet), tự động build/test/push image qua CI/CD, quan sát trạng thái bằng Prometheus/Grafana và truy vết request bằng `trace.id` chuẩn ECS JSON.
- **Công nghệ:** Java 21, Spring Boot 3.5.16, Maven 3.9.11, PostgreSQL 17.7, React 19 + Vite 7 + Nginx, Docker Compose v2, GitHub Actions, GHCR, Cloudflare Tunnel (`cloudflared 2026.12.0`), Prometheus v3.16.0, Grafana 13.3.1, Node Exporter v1.8.2; EFK đã chuẩn bị cấu hình, chưa triển khai trên Production (Fluentd + Elasticsearch 8.19.0 + Kibana 8.19.0).

## 2. Microservices & Database Architecture

| Thành phần | Trách nhiệm | Database / Role riêng |
|---|---|---|
| `frontend` | Giao diện React + Nginx reverse proxy `/api/` | Không |
| `gateway` | Cổng vào duy nhất, lọc allowlist route, truyền `X-Trace-Id` | Không |
| `catalog-service` | Danh mục sản phẩm và giữ/trả tồn kho | `minimart_catalog_db` / `catalog` |
| `customer-service` | Thông tin khách hàng, trừ ví và hoàn tiền | `minimart_customer_db` / `customer` |
| `order-service` | Tạo đơn và điều phối đồng bộ 6 bước | `minimart_order_db` / `orders` |
| `shipping-service` | Lập phiếu giao, bật/tắt cờ từ chối `OUTSIDE_DELIVERY_ZONE` | `minimart_shipping_db` / `shipping` |

Tất cả database nằm trong container PostgreSQL 17.7 (`minimart-postgres-1`), phân quyền tách biệt bằng [deploy/postgres/init/01-databases.sh](deploy/postgres/init/01-databases.sh) (`REVOKE ALL ... FROM PUBLIC`). Mạng `backend` cấu hình `internal: true`.

## 3. Quy trình nghiệp vụ & API Contract

### Quy trình đặt hàng 6 bước

1. `order-service` nhận yêu cầu đặt hàng, lưu đơn với trạng thái `PENDING`.
2. `order-service` gọi `catalog-service` kiểm tra và giữ tồn kho (`reserve`), nhận về tổng tiền đơn hàng.
3. `order-service` gọi `customer-service` trừ tiền trong ví khách hàng (`debit`).
4. `order-service` gọi `shipping-service` lập phiếu giao (`create`).
5. Nếu `shipping-service` từ chối (`HTTP 422`, `OUTSIDE_DELIVERY_ZONE`), `order-service` gọi `customer-service` hoàn tiền (`refund`) và gọi `catalog-service` trả tồn kho (`release`).
6. `order-service` kết đơn ở trạng thái `CONFIRMED` (nếu thành công) hoặc `CANCELLED` (`refunded=true`, `reason=OUTSIDE_DELIVERY_ZONE` nếu bị từ chối giao hàng). Thiếu tồn kho hoặc thiếu số dư ví trả `HTTP 409`; dữ liệu đầu vào không hợp lệ trả `HTTP 400`.

### Danh sách API endpoints chính (qua Gateway)

| Endpoint | Công dụng |
|---|---|
| `GET /healthz` | Kiểm tra sức khỏe Nginx frontend |
| `GET /api/products/{id}` | Xem thông tin sản phẩm (`{id, name, price, stock}`) |
| `GET /api/customers/{id}` | Xem thông tin khách hàng & số dư ví demo |
| `POST /api/orders` | Tạo đơn hàng mới |
| `GET /api/orders/{uuid}` | Tra cứu trạng thái đơn hàng theo UUID |
| `PUT /api/shipping/rejection` | Bật/tắt cờ `rejectOutsideZone` tại `shipping-service` |

> Gateway chặn toàn bộ đường dẫn `/internal/**` và `/actuator/**` (trả `HTTP 404` khi gọi từ ngoài).

### JSON mẫu

Request `POST /api/orders`:

```json
{
  "customerId": 1,
  "productId": 1,
  "quantity": 2,
  "address": "12 Nguyen Trai",
  "zone": "LOCAL"
}
```

- `customerId`, `productId`: số nguyên dương; `quantity`: `1–100`; `address`: không trống, tối đa 300 ký tự; `zone`: `LOCAL` hoặc `OUTSIDE`.

Response mẫu (thành công):

```json
{
  "id": "<ORDER_UUID>",
  "status": "CONFIRMED",
  "amount": 50000,
  "refunded": false,
  "reason": null,
  "traceId": "<TRACE_ID_32_HEX>"
}
```

Response mẫu (bị từ chối ngoài vùng giao):

```json
{
  "id": "<ORDER_UUID>",
  "status": "CANCELLED",
  "amount": 50000,
  "refunded": true,
  "reason": "OUTSIDE_DELIVERY_ZONE",
  "traceId": "<TRACE_ID_32_HEX>"
}
```

> **Lưu ý an toàn khi demo trên Production:** Chỉ thực hiện các lệnh `GET` trên môi trường Production. **Không chạy `POST /api/orders` hoặc `PUT /api/shipping/rejection` làm thay đổi dữ liệu Production**; hãy thực hiện kiểm thử ghi trên môi trường local/test riêng.

## 4. Docker Compose, CI/CD & GHCR

- **Local Compose:** `deploy/docker-compose.yml` (+ overlay `deploy/logging.yml` cho EFK).
- **Production Compose:** `deploy/docker-compose.prod.yml` (+ `deploy/monitoring.prod.yml` và `deploy/logging.prod.yml`). Không build trên EC2; kéo toàn bộ image từ GHCR.
- **CI/CD (`.github/workflows/ci.yml`):**
  - Job `verify` (PR & push `main`): `mvn -B clean verify`, `npm ci && npm test && npm run build`, `mvn -B -Plocal-test clean package`, `python3 scripts/smoke.py --local`.
  - Job `publish` (push `main`): Build và push lên `ghcr.io/<owner>/minimart-*` gắn tag 7 ký tự đầu của `GITHUB_SHA` (Production hiện dùng tag `ec1dd9a`) và `latest` cho 7 image (`frontend`, `gateway`, `catalog-service`, `customer-service`, `order-service`, `shipping-service`, `postgres`) cùng `minimart-fluentd`.

## 5. Biến môi trường (chỉ tên & mô tả — không lưu giá trị thật vào Git)

| Biến | Ý nghĩa |
|---|---|
| `IMAGE_TAG` | Tag 7 ký tự commit SHA trên GHCR (vd: `ec1dd9a`) |
| `HTTP_BIND_ADDRESS` | Địa chỉ bind Nginx frontend (Production: `127.0.0.1`) |
| `HTTP_PORT` | Cổng HTTP host cho frontend (Local: `80`, Production: `8080`) |
| `FRONTEND_API_URL` | Origin nội bộ của Gateway (`http://gateway:8080`) |
| `POSTGRES_PASSWORD` | Mật khẩu tài khoản quản trị `minimart_admin` |
| `CATALOG_DB_PASSWORD` | Mật khẩu role `catalog` |
| `CUSTOMER_DB_PASSWORD` | Mật khẩu role `customer` |
| `ORDER_DB_PASSWORD` | Mật khẩu role `orders` |
| `SHIPPING_DB_PASSWORD` | Mật khẩu role `shipping` |
| `GRAFANA_ADMIN_USER` | Tên đăng nhập Grafana (mặc định `admin`) |
| `GRAFANA_ADMIN_PASSWORD` | Mật khẩu quản trị Grafana (đặt trong `deploy/.env.prod`) |
| `MONITORING_BIND_ADDRESS` | Địa chỉ bind Prometheus/Grafana (`127.0.0.1`) |

> Tuyệt đối không commit `deploy/.env`, `deploy/.env.prod`, mật khẩu, token, hoặc file `.pem` lên Git.

## 6. Cài đặt, Chạy Local & Kiểm thử

### Chạy toàn bộ bằng Docker Compose (Local)

```sh
docker compose --env-file deploy/.env.example -f deploy/docker-compose.yml up --build -d
curl -fsS http://localhost/healthz
curl -fsS http://localhost/api/products/1
```

### Chạy và kiểm thử Frontend (Node.js 22.12+)

```sh
cd frontend
npm ci
cp .env.example .env
npm run dev
```

Kiểm thử & build frontend (`npm test` dùng HTTP giả lập, xem chi tiết tại [docs/FRONTEND_VALIDATION.md](docs/FRONTEND_VALIDATION.md)):

```sh
cd frontend
npm test
npm run build
npm run preview
```

### Kiểm thử Backend bằng Maven & Smoke Test Local

```sh
# Build & chạy unit test
mvn -B clean verify

# Build profile H2 biệt lập và chạy smoke test end-to-end không cần Docker
mvn -B -Plocal-test clean package
python scripts/smoke.py --local

# Hoặc chạy smoke test vào stack Docker Compose local (trên môi trường test, không chạy trên Production)
python scripts/smoke.py --base http://localhost
```

### Kiểm thử PostgreSQL local trên Windows (JDK 21 + PostgreSQL)

```powershell
$env:JAVA_HOME='C:/Program Files/Java/jdk-21'
mvn -B clean verify
python scripts/verify-local-postgres.py --pg-bin 'C:/Program Files/PostgreSQL/18/bin'
```

Chi tiết kết quả kiểm thử backend xem tại [docs/PHASE1_VALIDATION.md](docs/PHASE1_VALIDATION.md).

## 7. Triển khai Production & Backup/Restore

### Triển khai Production trên EC2

```sh
# 1. Khởi chạy 7 container ứng dụng & DB từ GHCR
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml pull
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml up -d

# 2. Khởi chạy Prometheus, Grafana & Node Exporter (không recreate app)
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml -f deploy/monitoring.prod.yml up -d --no-recreate prometheus grafana node-exporter
```

### Backup & Restore PostgreSQL (Blue-Green Migration)

```sh
# Backup từng database ở định dạng custom (-Fc)
docker exec minimart-postgres-1 pg_dump -U minimart_admin -Fc minimart_order_db > minimart_order_db.dump
# Kiểm tra toàn vẹn & checksum
docker exec -i minimart-postgres-1 pg_restore --list < minimart_order_db.dump >/dev/null
sha256sum *.dump > SHA256SUMS
# Restore trên server đích đã khởi tạo roles/DB
docker exec -i <pg_container> pg_restore -U minimart_admin -d minimart_order_db --single-transaction --exit-on-error < minimart_order_db.dump
```

### Cloudflare Quick Tunnel (`cloudflared-minimart`)

```sh
sudo systemctl status cloudflared-minimart --no-pager
sudo journalctl -u cloudflared-minimart -n 30 --no-pager
```

## 8. Monitoring, Logging & Incident Analysis

- **Prometheus & Grafana (Đang hoạt động trên Production):** Prometheus scrape `/actuator/prometheus` của Gateway, 4 microservice và `node-exporter` (**7/7 targets `UP`**). Grafana tự động provision datasource `minimart-prometheus` và dashboard 7 panel (`MiniMart Service Overview`). Truy cập an toàn qua SSH port forwarding (chi tiết xem [docs/MONITORING.md](docs/MONITORING.md)):
  ```powershell
  ssh -i "<PATH_TO_PEM>" -L 3000:127.0.0.1:3000 -L 9090:127.0.0.1:9090 <SSH_USER>@<EC2_PUBLIC_IP>
  ```
- **ECS JSON Logging & Trace ID:** Cả 5 ứng dụng Spring Boot bật `logging.structured.format.console=ecs`. `TraceFilter` đọc/sinh `X-Trace-Id` (32 ký tự hex thường) vào `MDC` (`trace.id`) và truyền tiếp qua header HTTP giữa Gateway -> Order -> Catalog/Customer/Shipping. Kiểm tra trực tiếp:
  ```sh
  # Xem log ECS JSON trong container
  docker logs --tail 10 minimart-order-service-1
  # Kiểm tra truyền X-Trace-Id qua Gateway
  curl -s -D - -o /dev/null -H "X-Trace-Id: 11112222333344445555666677778888" http://127.0.0.1:8080/api/products/1 | grep -i x-trace-id
  ```
- **EFK Stack (`deploy/logging.prod.yml` — Chưa triển khai trên Production):** Cấu hình service `fluentd` (Fluentd forwarder), `elasticsearch` (Elasticsearch 8.19.0, `-Xms512m -Xmx512m`) và `kibana` (Kibana 8.19.0, `--max-old-space-size=768`) đã được chuẩn bị sẵn (xem [docs/LOGGING.md](docs/LOGGING.md)). Tuy nhiên trên EC2 `t3.small` (1.9 GiB RAM), 7 container Production + Monitoring đã sử dụng ~1.2–1.3 GiB RAM và ~861–983 MiB Swap nên EFK **chưa được bật trên Production** để tránh OOM; khuyến nghị triển khai EFK trên node riêng >= 4 GiB RAM hoặc tắt tạm cụm Monitoring khi chạy demo EFK độc lập.
- **Incident Analysis:** Xem chi tiết phân tích sự cố tại [docs/INCIDENT_REPORT.md](docs/INCIDENT_REPORT.md).

## 9. Troubleshooting nhanh

- **Không vào được Grafana/Prometheus ở localhost:** Kiểm tra lại phiên SSH tunnel (`-L 3000:127.0.0.1:3000 -L 9090:127.0.0.1:9090`).
- **URL Quick Tunnel không phản hồi:** Kiểm tra `sudo systemctl status cloudflared-minimart` và `curl -fsS http://127.0.0.1:8080/healthz` trên EC2.
- **Kiểm tra trạng thái container & tài nguyên:** `docker ps`, `free -h`, `docker stats --no-stream`.

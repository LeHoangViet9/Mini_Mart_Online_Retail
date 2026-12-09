# MiniMart — Báo cáo sự cố và kịch bản demo DA-02

## Sơ đồ kiến trúc tổng thể

```mermaid
flowchart TB
    subgraph access["1. User Access"]
        U[User] --> CF[Cloudflare Quick Tunnel<br/>cloudflared trên EC2]
    end
    subgraph app["2. Application"]
        FE[React / Vite<br/>Nginx] -->|/api| GW[Spring Boot API Gateway]
    end
    subgraph services["3. Business Microservices"]
        direction TB
        CAT[Catalog Service]
        CUS[Customer Service]
        ORD[Order Service]
        SHIP[Shipping Service]
        ORD -->|reserve / release| CAT
        ORD -->|debit / refund| CUS
        ORD -->|create shipment| SHIP
    end
    subgraph data["4. Database"]
        PG[(PostgreSQL<br/>4 logical databases)]
    end
    CF -->|HTTP to 127.0.0.1:8080| FE
    GW --> CAT
    GW --> CUS
    GW --> ORD
    GW --> SHIP
    CAT -->|catalog DB| PG
    CUS -->|customer DB| PG
    ORD -->|order DB| PG
    SHIP -->|shipping DB| PG
```

```mermaid
flowchart TB
    subgraph monitoring["5. Monitoring — configured"]
        direction TB
        APP[Gateway + 4 microservices] -->|/actuator/prometheus| PROM[Prometheus]
        NODE[Node Exporter] -->|host metrics| PROM
        PROM -->|PromQL| GRAF[Grafana]
    end
    subgraph logging["6. Centralized Logging — configured, not active on Production"]
        APPLOG[5 apps<br/>ECS JSON stdout] -.->|Docker Fluentd logging driver| FLUENT[Fluentd]
        FLUENT -->|parse ECS, index| ES[(Elasticsearch)]
        KIB[Kibana] -->|search| ES
    end
```

`trace.id` là correlation ID được ghi vào ECS logs để đối chiếu log giữa các service, không phải OpenTelemetry distributed tracing. Cấu hình EFK tồn tại trong Compose nhưng hiện chưa chạy trên Production. Chi tiết và trạng thái từng thành phần: [sơ đồ kiến trúc](architecture/ARCHITECTURE.md), [Monitoring](MONITORING.md), [Logging / EFK](LOGGING.md).

**Phạm vi bằng chứng:** log ứng dụng của smoke test cục bộ/H2 ngày 20/11/2026, UTC. Đây không phải log Kibana hoặc log production. URL Cloudflare, dashboard có dữ liệu và EFK đang chạy chưa được xác minh; không dùng tài liệu này để tuyên bố các hạng mục đó đã hoạt động.

## Báo cáo sự cố

### 1. Hiện tượng

Trong smoke test cục bộ, request đặt hàng ngoài vùng bị Shipping từ chối có kiểm soát. Luồng hoàn tiền hoàn tất; response của smoke test cho đơn `<REDACTED_ORDER_ID>` là `CANCELLED`, `refunded=true`, `reason=OUTSIDE_DELIVERY_ZONE`.

### 2. Mã truy vết

`<REDACTED_TRACE_ID>`

### 3. Dòng thời gian

| Timestamp UTC | Service / mức | Bằng chứng |
|---|---|---|
| 04:10:13.838954700 | gateway / DEBUG | `POST "/api/orders"` |
| 04:10:13.848956000 | order-service / INFO | `Order PENDING` |
| 04:10:13.863949400 | catalog-service / INFO | `Inventory reserved` |
| 04:10:13.905951400 | customer-service / INFO | `Wallet debited`, amount=50000 |
| 04:10:13.927949700 | shipping-service / WARN | `Shipping rejected ... reason=OUTSIDE_DELIVERY_ZONE` |
| 04:10:13.945949600 | order-service / WARN | `Order cancellation caused by shipping rejection` |
| 04:10:13.978950100 | customer-service / INFO | `Wallet refunded` |

Hai WARN cách nhau `17.9999 ms` (xấp xỉ `18.000 ms`), tính trực tiếp từ timestamp trong log. Log của Gateway và bốn service nghiệp vụ cùng mang `trace.id` trên trong các file `.tools/smoke/*.log`; đó là log kiểm chứng local, không phải bằng chứng EFK.

### 4. Nguyên nhân gốc

```text
{"@timestamp":"2026-11-20T04:10:13.927949700Z","service":{"name":"shipping-service"},"log":{"level":"WARN"},"message":"Shipping rejected orderId=<REDACTED_ORDER_ID> reason=OUTSIDE_DELIVERY_ZONE","trace":{"id":"<REDACTED_TRACE_ID>"}}
```

Đây là điều kiện từ chối nghiệp vụ được bật trong smoke test; Shipping không ghi exception và không ghi địa chỉ khách hàng.

### 5. Hậu quả kéo theo

```text
{"@timestamp":"2026-11-20T04:10:13.945949600Z","service":{"name":"order-service"},"log":{"level":"WARN"},"message":"Order cancellation caused by shipping rejection orderId=<REDACTED_ORDER_ID>","error":{"type":"org.springframework.web.client.HttpClientErrorException$UnprocessableEntity"},"trace":{"id":"<REDACTED_TRACE_ID>"}}
```

Order nhận HTTP 422 từ Shipping, ghi WARN có `error.type`, yêu cầu Customer hoàn ví rồi lưu trạng thái `CANCELLED`. Log `Wallet refunded` và response smoke test xác nhận khoản hoàn thành công trong lần chạy cục bộ này.

### 6. Kết luận

Đây là từ chối nghiệp vụ có kiểm soát, không phải lỗi hạ tầng. Bằng chứng trên được trích từ log local H2 hiện có và đủ để đối chiếu mã truy vết/timing ở mức ứng dụng. Báo cáo nộp cuối vẫn cần tái tạo sự cố trên stack đang chạy, xác nhận cùng trace trong Kibana và chụp ảnh thật theo yêu cầu DA-02; không có timestamp production hay ảnh chụp nào được tạo giả.

## Đối chiếu yêu cầu DA-02

| Yêu cầu | Trạng thái trong repository | Còn cần xác minh |
|---|---|---|
| Dockerfile từng service và Compose | Đã có cấu hình; production Compose chỉ tham chiếu GHCR, không có `build:` | Không chạy Docker theo yêu cầu hiện tại; cần `config`, pull và `ps` trên môi trường được phép |
| Bốn service, bốn database, một gateway | Đã có trong source/schema/Compose; tài liệu validation cũ ghi nhận kiểm tra quyền DB | Dựng lại trên môi trường hiện tại nếu cần bằng chứng mới |
| CI build/test | Workflow đã cấu hình | Actions xanh của commit mới nhất |
| GHCR tag commit 7 ký tự | Workflow đã sửa để xuất bản 6 image ứng dụng, PostgreSQL mirror và Fluentd image, tag ngắn và `latest` | GitHub Actions/Packages sau lần push được cho phép |
| Production image, server Ubuntu/SSH | Compose production chỉ dùng image GHCR; không có build | GHCR pull, OS, người dùng quản trị, SSH và cấu hình máy chủ |
| Nginx và HTTPS Cloudflare | Nginx và hướng dẫn Quick Tunnel đã có; chưa có URL Cloudflare cấu hình trong repo | Chạy tunnel, xác minh URL HTTPS công khai và chứng chỉ |
| Prometheus | Scrape 5 ứng dụng và node-exporter đã cấu hình | Targets thật ở trạng thái UP |
| Grafana tối thiểu 6 panel | Có 7 panel; có rate, gauge, p95/p99 histogram, tài nguyên host và mô tả câu hỏi vận hành; có production overlay không build | Dashboard có sample thật; node-exporter phản ánh Linux host |
| ECS/EFK/trace bốn service | Source, overlay và pin phiên bản đã có; log local xác nhận một trace đi qua gateway + bốn service | Dựng EFK, data view/Kibana, truy vấn lại cùng trace trên stack đang chạy |
| Sơ đồ, báo cáo, README cá nhân | Có `docs/ARCHITECTURE.md`, báo cáo này và bảng phân công cá nhân trong README | Điền họ tên/MSSV; bổ sung ảnh/video thật sau khi xác minh |
| Video theo thứ tự đề bài | Có kịch bản dưới đây | Tự quay 7–10 phút sau khi các bước runtime có thể trình diễn |

## Kịch bản quay video 7–10 phút

Đây là kịch bản mục tiêu cho môi trường test riêng. Chỉ trình bày URL HTTPS, dữ liệu dashboard hoặc kết quả Kibana khi chúng đang hoạt động và được quan sát trực tiếp; EFK hiện chưa chạy trên Production. Dùng dữ liệu test, không để lộ `.env`, mật khẩu hoặc token. Nếu EFK chưa sẵn sàng, giới thiệu overlay và trạng thái chưa triển khai thay cho bước truy vấn Kibana.

| Thời gian | Thao tác và lời dẫn |
|---|---|
| 0:00–1:20 | Mở URL HTTPS Cloudflare thật. Giới thiệu ngắn MiniMart, đặt một đơn nội vùng và chỉ ra `CONFIRMED`; giữ lại order ID/trace ID để tra cứu. |
| 1:20–2:40 | Bật điều kiện từ chối trên môi trường test, đặt một đơn OUTSIDE; chỉ ra `CANCELLED`, hoàn tiền và trace ID. Khôi phục cờ từ chối sau thử nghiệm. |
| 2:40–4:00 | Mở Grafana. Chỉ ra request rate thay đổi sau thao tác, p95/p99 histogram, tỷ lệ lỗi, JVM và tài nguyên host; chỉ dùng số đang hiển thị thực tế. |
| 4:00–6:20 | Nếu EFK đang chạy trong môi trường test, mở Kibana, lọc trace ID của đơn vừa hủy và chỉ các trường log cùng timestamp thật. Nếu chưa chạy, trình bày overlay/cấu hình và trạng thái chưa triển khai; không mô phỏng kết quả Kibana. |
| 6:20–8:40 | Mở workflow GitHub Actions và giải thích bước verify/publish. Chỉ thực hiện push nếu đó là một phần của buổi demo đã được lên kế hoạch; không tuyên bố CI xanh trước khi kết quả hoàn tất. |
| 8:40–9:00 | Tóm tắt hai luồng đặt hàng và chuỗi truy vết; kết thúc bằng các bằng chứng vừa quan sát. |

Nếu một hạng mục chưa có dữ liệu hoặc chưa chạy, dừng ở mức giải thích cấu hình và ghi rõ chưa xác minh; không dựng ảnh chụp hoặc số liệu thay thế.

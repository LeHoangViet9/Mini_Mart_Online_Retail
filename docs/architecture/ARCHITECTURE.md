# MiniMart System Architecture

Sơ đồ này tóm tắt kiến trúc theo cấu hình Docker Compose trong repository. Các thành phần monitoring được cấu hình riêng trong `deploy/monitoring.prod.yml`; EFK được cấu hình trong `deploy/logging.prod.yml` nhưng hiện không chạy trên Production theo hồ sơ vận hành trong README.

## Tổng quan ứng dụng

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

    subgraph db["4. Database"]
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

    classDef access fill:#e8eefc,stroke:#4466aa,color:#172554
    classDef application fill:#dbeafe,stroke:#2563eb,color:#172554
    classDef business fill:#f1f5f9,stroke:#475569,color:#0f172a
    classDef database fill:#dcfce7,stroke:#16a34a,color:#14532d
    class U,CF access
    class FE,GW application
    class CAT,CUS,ORD,SHIP business
    class PG database
```

## 5–6. Monitoring và centralized logging

```mermaid
flowchart TB
    subgraph monitoring["5. Monitoring — cấu hình production"]
        direction TB
        PROM[Prometheus] -->|scrape /actuator/prometheus| APP[Gateway + 4 microservices]
        PROM -->|scrape /metrics| NODE[Node Exporter]
        PROM -->|self-scrape :9090| PROM
        GRAF[Grafana] -->|PromQL queries| PROM
    end

    subgraph logging["6. Centralized Logging — cấu hình sẵn, chưa chạy trên Production"]
        direction TB
        APPLOG[5 ứng dụng<br/>ECS JSON trên stdout] -.->|Docker Fluentd logging driver| FLUENT[Fluentd]
        FLUENT -->|parse ECS, index| ES[(Elasticsearch)]
        KIB[Kibana] -->|search| ES
    end

    classDef monitoringStyle fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef loggingStyle fill:#fce7f3,stroke:#db2777,color:#831843
    class APP,NODE,PROM,GRAF monitoringStyle
    class APPLOG,FLUENT,ES,KIB loggingStyle
```

`deploy/prometheus/prometheus.yml` cấu hình **7 scrape targets**: 6 target ứng dụng/host (Gateway, bốn service nghiệp vụ và Node Exporter) cùng 1 target Prometheus self-scrape. Prometheus chủ động scrape metrics từ các target; Grafana gửi truy vấn PromQL tới Prometheus để dựng dashboard. `deploy/monitoring.prod.yml` bind Prometheus/Grafana vào loopback; README ghi nhận trạng thái vận hành trước đó là 7/7 targets UP. Cấu hình không thay thế việc xác minh trạng thái trực tiếp trong buổi demo.

Logging path thể hiện cấu hình trong overlay: Docker Fluentd logging driver chuyển stdout của năm ứng dụng tới Fluentd; Fluentd parse ECS JSON và ghi Elasticsearch; Kibana truy vấn Elasticsearch. Overlay EFK chưa được bật trên EC2 Production theo README. Các ứng dụng vẫn phát ECS JSON ra stdout, xem được bằng `docker logs`.

`trace.id` là correlation ID được `TraceFilter` truyền trong header và ghi vào log ECS. Đây không phải OpenTelemetry distributed tracing. Sơ đồ chỉ thể hiện các lời gọi service và kết nối database có trong cấu hình/source; bốn service dùng bốn logical database riêng trong cùng PostgreSQL container.

## Trạng thái và bằng chứng

| Hạng mục | Được cấu hình | Trạng thái được ghi nhận |
|---|---|---|
| Application / PostgreSQL | `deploy/docker-compose.prod.yml` | Production dùng image GHCR; backend network là internal, frontend bind loopback |
| Monitoring | `deploy/monitoring.prod.yml`, `deploy/prometheus/prometheus.yml` | README ghi nhận 7/7 targets UP; xác minh lại khi demo |
| Application logs | Spring Boot ECS JSON ra stdout | Xem qua `docker logs`; log local smoke trong báo cáo không phải log Kibana/production |
| Centralized logging | `deploy/logging.prod.yml`, `deploy/fluentd/fluent.conf` | Chưa chạy trên Production theo README; không tuyên bố có bằng chứng Kibana |
| Correlation | `X-Trace-Id` / ECS `trace.id` | Correlation giữa log; không phải OpenTelemetry tracing |

Tài liệu vận hành chi tiết: [Monitoring](../MONITORING.md), [Logging / EFK](../LOGGING.md), [demo trực tiếp](../DEMO_SCRIPT.md).

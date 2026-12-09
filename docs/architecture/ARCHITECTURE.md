# MiniMart System Architecture

Sơ đồ duy nhất dưới đây tổng hợp kiến trúc ứng dụng và các luồng monitoring/logging theo cấu hình trong repository. Cấu hình không tự xác nhận trạng thái runtime: theo tài liệu vận hành hiện có, Prometheus/Grafana được ghi nhận hoạt động trên Production; EFK mới được cấu hình và chưa chạy trên Production.

```mermaid
flowchart TB
    subgraph access["1. User & Access"]
        direction TB
        USER[User / Browser]
        CF[Cloudflare Quick Tunnel<br/>cloudflared trên EC2]
        FE[Frontend<br/>React / Vite + Nginx]
        USER -->|HTTPS Request| CF
        CF -->|HTTP localhost:8080| FE
    end

    subgraph application["2. Application Layer — API Gateway & Microservices"]
        direction TB
        GW[API Gateway<br/>gateway]
        CAT[Catalog Service<br/>catalog-service]
        CUS[Customer Service<br/>customer-service]
        ORD[Order Service<br/>order-service]
        SHIP[Shipping Service<br/>shipping-service]
        GW -->|API Routing / HTTP| CAT
        GW -->|API Routing / HTTP| CUS
        GW -->|API Routing / HTTP| ORD
        GW -->|API Routing / HTTP| SHIP
        ORD -->|HTTP: reserve / release| CAT
        ORD -->|HTTP: debit / refund| CUS
        ORD -->|HTTP: create shipment| SHIP
    end

    FE -->|HTTP API Request /api| GW

    subgraph data["3. Data Layer — PostgreSQL"]
        direction TB
        PG[(PostgreSQL 17.7)]
        CDB[(minimart_catalog_db)]
        UDB[(minimart_customer_db)]
        ODB[(minimart_order_db)]
        SDB[(minimart_shipping_db)]
        PG ---|hosts| CDB
        PG ---|hosts| UDB
        PG ---|hosts| ODB
        PG ---|hosts| SDB
    end

    CAT -->|SQL / catalog role| CDB
    CUS -->|SQL / customer role| UDB
    ORD -->|SQL / orders role| ODB
    SHIP -->|SQL / shipping role| SDB

    subgraph monitoring["4. Monitoring — 7 Prometheus scrape targets"]
        direction TB
        PROM[Prometheus<br/>:9090]
        GRAF[Grafana]
        NODE[Node Exporter<br/>:9100 /metrics]
        PROM -->|Scrape Metrics: /actuator/prometheus| GW
        PROM -->|Scrape Metrics: /actuator/prometheus| CAT
        PROM -->|Scrape Metrics: /actuator/prometheus| CUS
        PROM -->|Scrape Metrics: /actuator/prometheus| ORD
        PROM -->|Scrape Metrics: /actuator/prometheus| SHIP
        PROM -->|Scrape Metrics: /metrics| NODE
        PROM -->|Self-scrape :9090| PROM
        GRAF -->|PromQL Query| PROM
    end

    subgraph logging["5. Logging — EFK configured; not running on Production"]
        direction TB
        DOCKER[Docker Engine<br/>Fluentd logging driver]
        FLUENT[Fluentd<br/>forward receiver :24224]
        ES[(Elasticsearch<br/>ECS log index)]
        KIB[Kibana<br/>search / dashboard]
        GW -->|ECS JSON stdout| DOCKER
        CAT -->|ECS JSON stdout| DOCKER
        CUS -->|ECS JSON stdout| DOCKER
        ORD -->|ECS JSON stdout| DOCKER
        SHIP -->|ECS JSON stdout| DOCKER
        DOCKER -->|Collect Logs / Forward :24224| FLUENT
        FLUENT -->|Parse ECS / Index Logs| ES
        KIB -->|Search Logs| ES
    end

    classDef accessStyle fill:#e8eefc,stroke:#4466aa,color:#172554
    classDef appStyle fill:#dbeafe,stroke:#2563eb,color:#172554
    classDef dataStyle fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef monitorStyle fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef loggingStyle fill:#fce7f3,stroke:#db2777,color:#831843
    class USER,CF,FE accessStyle
    class GW,CAT,CUS,ORD,SHIP appStyle
    class PG,CDB,UDB,ODB,SDB dataStyle
    class PROM,GRAF,NODE monitorStyle
    class DOCKER,FLUENT,ES,KIB loggingStyle
```

Prometheus target count: Gateway + four microservices + Node Exporter (6 application/host targets), plus Prometheus itself (1 self-scrape) = **7 targets**. Prometheus initiates scrapes; Grafana queries Prometheus with PromQL. The edges show configured scrape/query directions, not metric response packets.

The logging overlay configures the Docker Fluentd logging driver for the Gateway and four microservices. It forwards their ECS JSON stdout logs to Fluentd, which parses and indexes them in Elasticsearch; Kibana searches Elasticsearch. This is the configured path only: Fluentd, Elasticsearch, and Kibana are **not reported as running on Production** in the repository evidence. ECS `trace.id` is a correlation ID in application logs, not OpenTelemetry distributed tracing. Local smoke logs with a shared ID are not evidence of Production EFK ingestion.

The four service-to-database assignments and inter-service calls in the diagram are based on the current Compose and application configuration. The four logical databases share one PostgreSQL container; no separate database is implied for the Gateway.

Further operational details: [Monitoring](../MONITORING.md), [Logging / EFK](../LOGGING.md), [demo script](../DEMO_SCRIPT.md).

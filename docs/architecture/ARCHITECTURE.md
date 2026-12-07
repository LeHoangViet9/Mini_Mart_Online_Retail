# MiniMart System Architecture

Sơ đồ dưới đây phản ánh **kiến trúc thực tế** dựa trên các file Compose trong repository (`deploy/docker-compose.prod.yml`, `deploy/monitoring.prod.yml`, `deploy/logging.prod.yml`, `deploy/prometheus/prometheus.yml`) và trạng thái vận hành hiện tại trên AWS EC2 (`t3.small`, 2 vCPU, 2 GiB RAM + 2 GiB Swap, commit `ec1dd9a`).

```mermaid
flowchart LR
    User["Internet / User Browser"] -->|"HTTPS public endpoint (URL redacted)"| CF["Cloudflare Quick Tunnel (cloudflared-minimart)"]

    subgraph ec2["AWS EC2 Production (Ubuntu 24.04 - Loopback & Internal Only)"]
        CF -->|"HTTP 127.0.0.1:8080"| Frontend["Nginx Frontend (minimart-frontend-1)"]

        subgraph edge["Docker Network: minimart_edge"]
            Frontend -->|"/api/** (HTTP)"| Gateway["API Gateway (minimart-gateway-1 :8080)"]
        end

        subgraph backend["Docker Network: minimart_backend (internal: true)"]
            Gateway -->|"X-Trace-Id"| Catalog["Catalog Service (:8080)"]
            Gateway -->|"X-Trace-Id"| Customer["Customer Service (:8080)"]
            Gateway -->|"X-Trace-Id"| Order["Order Service (:8080)"]
            Gateway -->|"X-Trace-Id"| Shipping["Shipping Service (:8080)"]

            Order -->|"1. Reserve / Release (X-Trace-Id)"| Catalog
            Order -->|"2. Debit / Refund (X-Trace-Id)"| Customer
            Order -->|"3. Create Shipment (X-Trace-Id)"| Shipping

            PG[("PostgreSQL 17.7 (minimart-postgres-1 :5432)")]
            Catalog -->|"role: catalog"| DB1[("minimart_catalog_db")]
            Customer -->|"role: customer"| DB2[("minimart_customer_db")]
            Order -->|"role: orders"| DB3[("minimart_order_db")]
            Shipping -->|"role: shipping"| DB4[("minimart_shipping_db")]
            AdminRole["PostgreSQL role: minimart_admin (admin role, not a 5th business DB)"]
            PG --- DB1
            PG --- DB2
            PG --- DB3
            PG --- DB4
            PG --- AdminRole
        end

        subgraph monitoring["Docker Network: minimart_monitoring (Active - SSH Tunnel Only)"]
            Prom["Prometheus v3.16.0 (127.0.0.1:9090)"]
            Graf["Grafana 13.3.1 (127.0.0.1:3000)"]
            NodeExp["Node Exporter v1.8.2 (:9100)"]
            Graf -->|"PromQL"| Prom
            Prom -->|"Host Metrics"| NodeExp
        end

        Prom -->|"/actuator/prometheus (15s)"| Gateway
        Prom -->|"/actuator/prometheus"| Catalog
        Prom -->|"/actuator/prometheus"| Customer
        Prom -->|"/actuator/prometheus"| Order
        Prom -->|"/actuator/prometheus"| Shipping

        subgraph prodlogs["Production Logging (Active)"]
            ECS["Docker stdout / ECS JSON (view via docker logs, trace.id)"]
        end

        Gateway -->|"ECS JSON"| ECS
        Catalog -->|"ECS JSON"| ECS
        Customer -->|"ECS JSON"| ECS
        Order -->|"ECS JSON"| ECS
        Shipping -->|"ECS JSON"| ECS

        subgraph efk["EFK Stack (Configured in logging.prod.yml - Not Deployed on Production)"]
            Fluentd["Fluentd Forwarder (prepared, not running)"]
            ES[("Elasticsearch 8.19.0 (prepared, not running)")]
            Kibana["Kibana 8.19.0 (127.0.0.1:5601, not running)"]
            Fluentd -.->|"minimart-* (not active)"| ES
            Kibana -.-> ES
        end

        ECS -.->|"fluentd driver (configured, not deployed on Prod)"| Fluentd
    end

    Admin["DevOps / Admin"] -.->|"SSH -L 3000:127.0.0.1:3000"| Graf
    Admin -.->|"SSH -L 9090:127.0.0.1:9090"| Prom
```

## Phân tách mạng và trạng thái triển khai

| Lớp / Mạng | Thành phần | Phơi bày cổng | Trạng thái trên Production |
|---|---|---|---|
| **Public Access** | `cloudflared-minimart` (systemd) | HTTPS public endpoint (URL redacted) | **Active** |
| **Edge** (`minimart_edge`) | `frontend` (Nginx), `gateway` | `127.0.0.1:8080` (chỉ loopback) | **Active** |
| **Backend** (`minimart_backend`, `internal: true`) | 4 microservices + `postgres` (4 DB nghiệp vụ + role `minimart_admin`) | Không mở ra host/Internet | **Active** |
| **Monitoring** (`minimart_monitoring` + `backend`) | `prometheus`, `grafana`, `node-exporter` | `127.0.0.1:9090`, `127.0.0.1:3000` (qua SSH tunnel) | **Active (7/7 targets UP)** |
| **Production Logging** | Docker `stdout` (ECS JSON + `trace.id`) | Xem qua `docker logs` | **Active** |
| **EFK Stack** (`logging-ingest`, `logging-data`, `logging-ui`) | `fluentd`, `elasticsearch`, `kibana` | `127.0.0.1:5601` (cấu hình sẵn trong `deploy/logging.prod.yml`) | **Not Deployed** (giới hạn 1.9 GiB RAM trên EC2) |

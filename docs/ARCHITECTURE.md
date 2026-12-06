# MiniMart architecture

```mermaid
flowchart LR
    Browser[Browser] -->|HTTPS public URL| CF[Cloudflare Quick Tunnel]
    CF -->|Tunnel to localhost:80| Nginx[Frontend / Nginx]
    subgraph edge["Docker network: edge"]
        Nginx -->|/api| Gateway[Gateway]
    end
    subgraph backend["Docker network: backend (internal)"]
        Gateway --> Catalog[Catalog service]
        Gateway --> Customer[Customer service]
        Gateway --> Order[Order service]
        Gateway --> Shipping[Shipping service]
        Order --> Catalog
        Order --> Customer
        Order --> Shipping
        Catalog --> CatalogDB[(catalog database)]
        Customer --> CustomerDB[(customer database)]
        Order --> OrderDB[(order database)]
        Shipping --> ShippingDB[(shipping database)]
        PostgreSQL[(PostgreSQL container)] --- CatalogDB
        PostgreSQL --- CustomerDB
        PostgreSQL --- OrderDB
        PostgreSQL --- ShippingDB
        Prometheus[Prometheus] -->|Actuator scrape| Gateway
        Prometheus --> Catalog
        Prometheus --> Customer
        Prometheus --> Order
        Prometheus --> Shipping
    end
    subgraph monitoring["Docker network: monitoring"]
        Grafana[Grafana]
        NodeExporter[node-exporter]
    end
    Grafana --> Prometheus
    Prometheus --> NodeExporter

    subgraph ingest["Docker network: logging-ingest"]
        DockerEngine[Docker Engine logging driver] -->|Forward 24224 to fixed host-routable IP| Fluentd[Fluentd]
    end
    subgraph logdata["Docker network: logging-data (internal)"]
        Fluentd -->|Parse ECS JSON and index| Elasticsearch[(Elasticsearch)]
        Kibana[Kibana] --> Elasticsearch
    end
    Gateway -. stdout .-> DockerEngine
    Catalog -. stdout .-> DockerEngine
    Customer -. stdout .-> DockerEngine
    Order -. stdout .-> DockerEngine
    Shipping -. stdout .-> DockerEngine
```

In the production Compose file, only the frontend is published and is bound to
`127.0.0.1` by default; `cloudflared` runs on the host and provides the public
HTTPS endpoint. The URL of a Quick Tunnel is generated at runtime and is not
stored in this repository. Gateway and application services are not published
to the host. PostgreSQL owns four separate logical databases.

The logging path is distinct from application traffic: Docker Engine sends
stdout through the `logging-ingest` bridge to Fluentd's fixed address, then
Fluentd sends parsed ECS records to Elasticsearch over the private
`logging-data` network. Kibana reads Elasticsearch over that same private
network. Prometheus scrapes application Actuator endpoints and node-exporter;
Grafana queries Prometheus.

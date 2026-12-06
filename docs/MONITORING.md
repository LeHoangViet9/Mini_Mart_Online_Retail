# Prometheus and Grafana

MiniMart exposes Spring Boot Actuator metrics at `/actuator/prometheus`. Compose starts Prometheus and Grafana and provisions a seven-panel dashboard. The dashboard configuration is not evidence that the services are running or that Prometheus currently has samples.

## Local setup

1. Add a strong `GRAFANA_ADMIN_PASSWORD` and `MONITORING_BIND_ADDRESS=127.0.0.1` to `deploy/.env`. Do not commit this file.
2. Start the stack from the repository root:

   ```powershell
   docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build
   ```

3. Open `http://localhost:3000`, sign in with the configured Grafana username/password, and select **Dashboards → MiniMart → MiniMart Service Overview**.
4. Open `http://localhost:9090/targets` and confirm `gateway`, `catalog-service`, `customer-service`, `order-service`, `shipping-service`, and `node-exporter` show **UP**.

The dashboard has seven panels: HTTP request rate (counter/rate), 5xx ratio, HTTP p95 and p99 (histogram), JVM heap used (gauge), Linux host CPU and available memory (node-exporter metrics), and scrape health. Every panel describes the operational question it answers. HTTP histogram buckets are enabled in each Spring Boot service configuration. Prometheus scrapes every 15 seconds and retains samples for seven days.

Host resource panels require node-exporter to read the Linux host's `/proc`, `/sys`, and root filesystem. On Docker Desktop these are not necessarily measurements of the Windows host; verify the values on the Linux server before using them as server evidence.

## EC2 access

The default bind address is `127.0.0.1`, so ports 3000 and 9090 are not exposed to the public internet. Keep this default. For a browser demo on EC2, use an authenticated tunnel or later put Grafana behind the HTTPS reverse proxy. Do not add public security-group rules for Prometheus. Do not paste Grafana credentials into source control or chat.

After deployment, inspect target health from the EC2 shell:

```bash
curl -fsS http://localhost:9090/api/v1/targets
```

Do not claim the dashboard is operational until all five application scrape targets and node-exporter are `UP` and the panels display real samples. A graph with no traffic can be empty until API requests are made and Prometheus has scraped the resulting counters/histograms.

For production, combine the GHCR-only application Compose file with the
no-build monitoring overlay:

```sh
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml -f deploy/monitoring.prod.yml pull
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml -f deploy/monitoring.prod.yml up -d
```

The overlay binds Prometheus/Grafana to loopback and uses node-exporter host
mounts for Linux server metrics. Configure `GRAFANA_ADMIN_PASSWORD` only in
`deploy/.env.prod`; access the dashboards through an authenticated local
forward, not a public security-group rule.

# Centralized logs (EFK)

The logging overlay adds Fluentd, Elasticsearch, and Kibana without changing the normal application Compose file. It sends the five application containers' ECS JSON stdout logs through Docker's Fluentd logging driver. Fluentd parses the Docker `log` field and indexes the ECS fields in Elasticsearch. The Fluentd image pins `fluent-plugin-elasticsearch` 5.4.4 and the Elasticsearch Ruby client 8.19.3 to match the Elasticsearch 8.19 server.

The previous `compatible-with=9` failure is caused by an Elasticsearch Ruby client 9.x sending a compatibility media-type header to an Elasticsearch 8.x server. Keep the server on 8.19.x and the Fluentd plugin/client on the pinned 5.4.4/8.19.3 versions together; do not suppress compatibility checks or mix in a 9.x client. Rebuild the Fluentd image after changing these pins. This repository configuration is not proof that the collector or Kibana is running.

## Start locally

Create `deploy/.env` from the sample, set a private Grafana password, and do not commit that file. Run from the repository root. Start the collector and storage first so Docker can connect to Fluentd when application containers are created:

```powershell
docker compose --env-file deploy/.env -f deploy/docker-compose.yml -f deploy/logging.yml up -d elasticsearch fluentd kibana
docker compose --env-file deploy/.env -f deploy/docker-compose.yml -f deploy/logging.yml up -d --build gateway catalog-service customer-service order-service shipping-service frontend postgres prometheus grafana node-exporter
```

Kibana is available at `http://localhost:5601`. Elasticsearch is private and is not published to the host. The logging driver reaches Fluentd at `172.30.50.10:24224`; the address is an IP because the driver runs in the Docker Engine and does not use the Compose service-name resolver.

## Verify the pipeline

1. Open `http://localhost:5601` and create a data view named `minimart-*` using `@timestamp` as the time field.
2. Send one successful order and one order rejected by Shipping. The order response contains `traceId`.
3. In Discover, filter `trace.id : "<traceId>"`. The rejected flow should show records from `order-service`, `catalog-service`, `customer-service`, and `shipping-service` with the same value.
4. Expand the Shipping `WARN` and Order `WARN` records. The Shipping rejection is the root cause; the Order warning is the downstream effect. Use their `@timestamp` values to calculate the delay in milliseconds.

The logging driver is applied when containers are created. After changing the logging configuration, recreate the application containers with the second Compose command. Do not use `down -v`; that would delete PostgreSQL and Elasticsearch data.

## Production images

The production logging overlay `deploy/logging.prod.yml` uses the CI-published
`ghcr.io/lehoangviet9/minimart-fluentd:${IMAGE_TAG}` image and has no `build:`
directive. Elasticsearch and Kibana use pinned Elastic 8.19.0 images. Set
`IMAGE_TAG` to the same seven-character commit tag as the application images
and authenticate to GHCR before pulling. Start logging storage/collector before
recreating app containers so the Docker logging driver has a receiver:

```sh
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml -f deploy/logging.prod.yml pull
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml -f deploy/logging.prod.yml up -d elasticsearch fluentd kibana
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml -f deploy/logging.prod.yml up -d
```

Kibana binds to `127.0.0.1:5601`; use SSH forwarding or an authenticated
administrative path. Do not publish Elasticsearch, Fluentd, or Kibana ports
to the public internet.

## Memory

The local Compose overlay caps Elasticsearch at a 512 MB heap and Kibana's Node heap at 768 MB. The EC2 host previously reported about 2 GB of RAM, so do not run this overlay there together with the application and monitoring stacks until the host has enough memory. The assignment allows running monitoring and logging stacks at different times while developing, but both need to be available for the final demo.

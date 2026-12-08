# MiniMart Reliability Test Environment

This Compose project is a separate, not-yet-started environment for controlled reliability tests. It uses project `minimart-reliability`, its own four databases, PostgreSQL volume, networks and container names. It must never reuse resources or credentials from `minimart`, `minimart-itest`, Production or SpaCare.

## Credentials

Copy `.env.example` to `.env` in this directory. Generate six fresh and mutually distinct random values for the PostgreSQL admin password, four service-role passwords and Fault Proxy control token. Do not reuse credentials from another environment. `.env` is ignored by Git; do not print or commit it.

`-StaticOnly` resolves topology with `.env.example` and does not verify credentials. Full validation requires the prepared `.env`. Neither mode authorizes starting containers or running tests.

## Static validation

```powershell
powershell.exe -ExecutionPolicy Bypass -File deploy/reliability-test/scripts/validate-config.ps1 -StaticOnly
```

After preparing `.env`, run the full validator:

```powershell
powershell.exe -ExecutionPolicy Bypass -File deploy/reliability-test/scripts/validate-config.ps1
```

The validator resolves Compose JSON with the selected absolute env-file path. It checks project/services/container names, network membership and isolation, volume/mount, ports, DB/API/upstream URLs, proxy listeners/routes/defaults/TTL/control bind, effective resolved credentials, process overrides, known Local/Test/Production references and Git ignore status. It also probes loopback port 28080. It never prints resolved configuration or secret values. A pass confirms configuration only.

## Network and request flow

Only Frontend is published, on `127.0.0.1:28080`. Frontend belongs only to the Reliability edge network. Gateway belongs to edge and internal backend. PostgreSQL, backends and Fault Proxy are backend-only. No database, backend or proxy port is published. Fault Proxy's private control listener binds to container loopback `127.0.0.1:8090`, so other containers cannot reach it over the backend network. It is not routed by Gateway or Frontend. `faultctl.py` runs inside the Fault Proxy container and uses loopback.

Browser → Frontend → Gateway. Gateway order routes go through `fault-proxy:8084` to Order. Order calls Catalog, Customer and Shipping through proxy listeners `8081`, `8082` and `8083`. Gateway's product/customer/shipping routes go directly to those services.

Data routes are allowlisted by method and path. For allowed routes the proxy forwards the method, exact request target (including query), body, trace ID, and end-to-end headers, including repeated values. It removes hop-by-hop headers and headers nominated by `Connection`, recalculates Content-Length, closes the caller connection and never retries. This is a bounded HTTP/1.1 relay for the listed MiniMart routes, not a general-purpose transparent proxy. Request and response bodies are limited to 1 MiB. Request bodies over the limit and chunked requests are rejected. Chunked upstream responses are decoded and relayed with a new Content-Length; oversized, incomplete or unsupported upstream responses are rejected with HTTP 502 without forwarding upstream body bytes. `Content-Encoding` describes the representation and is preserved unchanged. Response trailers are not forwarded.

## Fault modes

Fault injection is OFF at startup and the rule list starts empty. Each rule must specify an exact route, method, request target (path and optional exact query), 32-character `X-Trace-Id`, and TTL from 1 to 300 seconds. TTL uses a monotonic clock. Expired rules are pruned on list, arm, disarm and match operations, and cannot be consumed. A matching rule is removed atomically under a lock before its action. Duplicate route/method/request-target/trace matchers are rejected. Health checks and unrelated traffic do not consume rules.

The control API requires the Reliability-only bearer token and constant-time comparison. Use `faultctl.py` inside the Fault Proxy container to list, arm or disarm rules.

- `reset_before_forward`: reset the caller connection without contacting the downstream. This is a connection failure before downstream processing.
- `http_503_before_forward`: return a synthetic 503 without contacting the downstream. This is also a pre-processing failure.
- `drop_after_success`: forward the request, fully receive a successful downstream response, then reset the caller connection without relaying that response. The caller sees a connection reset/failed response, not necessarily a read timeout.
- `delay_after_success`: fully receive a successful downstream response, delay it, then attempt to relay it. If the delay exceeds Order's read timeout, Order can time out while the proxy later attempts to write to a closed connection. This differs from an immediate reset.

The control client accepts commands in the proxy container, for example:

```text
python /app/faultctl.py list
python /app/faultctl.py arm --rule-id debit-loss-001 --route customer --method POST --path /internal/payments --trace-id <32-lowercase-hex-trace> --action drop_after_success --ttl-seconds 60
python /app/faultctl.py disarm --rule-id debit-loss-001
```

After-success actions apply only to a 2xx response. If the downstream returns non-2xx, the proxy relays it and consumes the matched rule without applying the after-success action. Fault logs contain rule ID, route, method, path, trace ID and outcome; they do not log body or credentials.

Source review shows Catalog reserve, Customer debit/refund and Shipping create are synchronous controller calls to `@Transactional` service methods. The local transaction completes when that method returns, before the controller writes its normal successful response. Therefore a complete success response received by the proxy is evidence that the corresponding service method completed its local transaction in the reviewed source. It is not a distributed commit and does not prove other databases committed or the expected rows exist; confirm rows with read-only SELECTs. A connection failure before receiving an upstream response does not establish whether that service committed.

## Initialization failure

If PostgreSQL initialization fails partway through, do not rerun the init script against a volume of uncertain state. A possible partial initialization is a data directory with `PG_VERSION` present but one or more expected Reliability databases or roles absent. This is only an indicator; verify `pg_database` and `pg_roles` with a separately approved read-only procedure before deciding the state. Stop if it is partial or unclear. Do not automatically drop roles/databases or delete/reset the volume. Recovery or teardown requires separate approval.

## Safe operation requirements

Use Reliability-only fixtures and a fresh trace ID per scenario. Arm one rule before one specifically approved request. Do not retry timed-out POSTs. Confirm that a rule is disarmed, consumed or expired before another scenario. If an outcome is uncertain, stop writes and inspect order, reservation, payment and shipment state. The proxy does not perform compensation or cleanup. Recovery and teardown require separate approval and must target only this Reliability project and its named volume.

Before any startup approval, require a successful Full Validator, an unused loopback port, and review of the resolved model. After separate startup approval, verify runtime project labels, resource attachments, database targets and an empty fault rule list. Each integration/fault/concurrency scenario requires separate approval. This README does not authorize image builds, startup, fault arming or business requests.

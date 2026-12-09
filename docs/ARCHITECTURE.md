# MiniMart architecture

The single, slide-friendly architecture diagram is maintained in [architecture/ARCHITECTURE.md](architecture/ARCHITECTURE.md). It combines the application, data, monitoring, and logging layers, and distinguishes configured components from services reported as running on Production.

It reflects the routes and database assignments in Docker Compose and service configuration, Prometheus scrape targets, and the Fluentd logging overlay. EFK is configured but is not running on Production according to the current repository documentation. `trace.id` is a log correlation ID, not OpenTelemetry distributed tracing.

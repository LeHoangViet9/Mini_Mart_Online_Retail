# MiniMart architecture

The current, slide-friendly architecture diagrams are maintained in [architecture/ARCHITECTURE.md](architecture/ARCHITECTURE.md). They separate the vertical application overview from Monitoring and Centralized Logging, and distinguish configured components from services reported as running on Production.

The application diagram reflects the verified routes and database assignments in Docker Compose and service configuration. The observability diagram reflects the Prometheus scrape configuration and the Fluentd logging overlay. EFK is configured but is not running on Production according to the current repository documentation. `trace.id` is a log correlation ID, not OpenTelemetry distributed tracing.

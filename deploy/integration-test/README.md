# MiniMart Integration Test stack

This configuration is isolated from the default `minimart` Local Compose project. It uses project `minimart-itest`, explicit `minimart-itest-*` containers, networks and PostgreSQL volume, and binds only the frontend to `127.0.0.1:18080` by default. PostgreSQL and backend ports are not published.

## Configuration validation

Copy `.env.example` to `.env` in this directory. Replace each password with a unique Test-only value (at least 20 characters); do not reuse values from Local, Production, or another project. The `.env` file is ignored by Git. Never put credentials on the command line or print them. Keep the Test HTTP port local and unused; `18080` is the default.

Run the static-only review first:

```powershell
powershell.exe -ExecutionPolicy Bypass -File deploy/integration-test/scripts/validate-config.ps1 -StaticOnly
```

Static-only mode resolves the placeholder example and verifies topology, but reports credentials as NOT VERIFIED and never authorizes startup. After preparing `.env`, run the full validator:

```powershell
powershell.exe -ExecutionPolicy Bypass -File deploy/integration-test/scripts/validate-config.ps1
```

The full validator resolves JSON with that exact `.env`, checks the resolved project, services, container names, networks, volume/mounts, API and database targets, port bindings, credential placeholders/uniqueness, and relevant inherited Compose overrides. It fails closed and never prints the resolved model or secret values. A `PASS` means configuration checks passed only; it does not start the stack and does not replace separate approval for startup or writes.

## Initialization and fixture behavior

The Test-only PostgreSQL init script creates roles first and then the four `minimart_itest_*_db` databases. It is mounted read-only and runs only during first initialization of a fresh PostgreSQL data directory. If initialization fails, some roles or databases may already have been created. Do not restart/reuse that volume or attempt to rerun the init script; stop and mark the Test volume as incomplete. Recovery requires a separately approved, explicitly Test-only plan after confirming the exact volume; never point recovery at Local/Production and never use global prune/reset commands.

Application schemas initialize on service startup and insert the existing baseline product/customer ID 1 only if absent. Those baseline rows remain unchanged. Dedicated Test fixture IDs are 97001 and have `INTEGRATION TEST` labels. The fixture files are not mounted for automatic execution.

Seed one database at a time, only after separate approval and runtime isolation checks. Example commands (do not run during configuration review):

```powershell
Get-Content -Raw deploy/integration-test/fixtures/seed-catalog.sql | docker exec -i minimart-itest-postgres psql -U minimart_itest_admin -d minimart_itest_catalog_db -v ON_ERROR_STOP=1
Get-Content -Raw deploy/integration-test/fixtures/seed-customer.sql | docker exec -i minimart-itest-postgres psql -U minimart_itest_admin -d minimart_itest_customer_db -v ON_ERROR_STOP=1
```

Each file wraps its own database's guard and insert in a transaction. If a fixture ID already exists, the transaction rolls back and the script stops without overwriting it. If catalog seeding commits but customer seeding fails, inspect each Test database with read-only queries. Keep the successful catalog fixture and run only the customer seed after investigating its failure; do not rerun the whole sequence blindly. If the existing row is unexpected, stop for review—there is no automatic delete/update recovery.

## Phase 7.5B preconditions

Before any startup or write, require a successful full validator using the prepared Test `.env`, no inherited overrides, unused loopback port, and explicit review of resolved destinations. Verify at runtime that all seven containers, both networks, the PostgreSQL mount, and the project label are the expected `minimart-itest` resources, and that the Test databases are newly initialized or explicitly approved for reuse. Confirm fixture IDs and initial stock/wallet values using Test-only read-only queries. Use only Test data with unique `INTEGRATION TEST ONLY <case-id>` addresses; never copy Local/Production records. Write methods are allowed only in this separate Test environment after another explicit approval. The shipping rejection flag has no GET endpoint, so capture the Test PUT response and verify state with a Test-only read-only database query; do not change Local settings.

Reset or replacement of the Test volume is a separate destructive action and needs separate approval. Target only `minimart-itest` and `minimart-itest-postgres-data`; verify project label, mount and exact volume before proceeding. Never use a global volume prune or select the Local project.

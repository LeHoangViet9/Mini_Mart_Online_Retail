param([switch]$StaticOnly)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$compose = Join-Path $root 'deploy\integration-test\docker-compose.yml'
$exampleEnv = Join-Path $root 'deploy\integration-test\.env.example'
$realEnv = Join-Path $root 'deploy\integration-test\.env'

function Pass([string]$message) { Write-Output "PASS: $message" }
function Stop-Validation([string]$message) { throw "FAIL: $message" }
function Get-Items($value) {
    if ($null -eq $value) { return @() }
    return @($value)
}

if (-not (Test-Path $compose)) { Stop-Validation 'Test Compose file is missing' }
if ($StaticOnly) {
    $envFile = $exampleEnv
    Write-Output 'MODE: Static only; placeholder credentials are not accepted for startup.'
} else {
    if (-not (Test-Path $realEnv)) { Stop-Validation 'Expected deploy/integration-test/.env is missing; prepare Test-only values first' }
    $envFile = (Resolve-Path $realEnv).Path
    if ((Split-Path $envFile -Parent) -ne (Split-Path $exampleEnv -Parent)) { Stop-Validation 'Env file is outside the Integration Test directory' }
}

# Reject inherited variables that can alter Compose selection or interpolation.
$blockedOverrides = @(
    'COMPOSE_PROJECT_NAME','COMPOSE_FILE','COMPOSE_PROFILES','COMPOSE_ENV_FILES',
    'COMPOSE_PATH_SEPARATOR','COMPOSE_DISABLE_ENV_FILE','DOCKER_HOST','DOCKER_CONTEXT',
    'POSTGRES_PASSWORD','CATALOG_DB_PASSWORD','CUSTOMER_DB_PASSWORD','ORDER_DB_PASSWORD',
    'SHIPPING_DB_PASSWORD','ITEST_HTTP_PORT'
)
foreach ($key in $blockedOverrides) {
    if (Test-Path "Env:$key") { Stop-Validation "Inherited environment override is set: $key. Clear it explicitly and rerun." }
}

# Keep resolved JSON in memory only: it contains passwords. Never print raw Compose output.
$configJson = & docker compose --env-file $envFile -f $compose config --format json 2>$null
if ($LASTEXITCODE -ne 0 -or -not $configJson) { Stop-Validation 'docker compose config could not resolve the selected Test files' }
try { $model = ($configJson -join "`n") | ConvertFrom-Json }
catch { Stop-Validation 'Resolved Compose output was not valid JSON' }

if ($model.name -cne 'minimart-itest') { Stop-Validation 'Resolved Compose project name is not minimart-itest' }
Pass 'Resolved project name is minimart-itest'
$expectedServices = @('postgres','catalog-service','customer-service','order-service','shipping-service','gateway','frontend')
$serviceNames = @($model.services.PSObject.Properties.Name | Sort-Object)
if (Compare-Object ($expectedServices | Sort-Object) $serviceNames) { Stop-Validation 'Resolved model does not contain exactly the seven expected services' }
Pass 'Resolved model contains exactly seven expected services'

$expectedContainers = @{
    'postgres'='minimart-itest-postgres'; 'catalog-service'='minimart-itest-catalog-service'
    'customer-service'='minimart-itest-customer-service'; 'order-service'='minimart-itest-order-service'
    'shipping-service'='minimart-itest-shipping-service'; 'gateway'='minimart-itest-gateway'
    'frontend'='minimart-itest-frontend'
}
foreach ($service in $expectedServices) {
    if ($model.services.$service.container_name -cne $expectedContainers[$service]) { Stop-Validation "Unexpected container name for $service" }
}
Pass 'All container names use the required Test identities'

if ($model.networks.backend.name -cne 'minimart-itest-backend' -or $model.networks.backend.internal -ne $true) { Stop-Validation 'Backend network name or internal flag is unsafe' }
if ($model.networks.edge.name -cne 'minimart-itest-edge' -or $model.networks.edge.internal -eq $true) { Stop-Validation 'Edge network name or mode is unexpected' }
Pass 'Resolved Test networks are named and backend is internal'

function NetworkNames($service) { @($service.networks.PSObject.Properties.Name | Sort-Object) }
function Assert-Networks([string]$name, [string[]]$expected) {
    $actual = NetworkNames $model.services.$name
    if (Compare-Object ($expected | Sort-Object) $actual) { Stop-Validation "Unexpected network membership for $name" }
}
Assert-Networks 'postgres' @('backend')
Assert-Networks 'catalog-service' @('backend')
Assert-Networks 'customer-service' @('backend')
Assert-Networks 'order-service' @('backend')
Assert-Networks 'shipping-service' @('backend')
Assert-Networks 'gateway' @('backend','edge')
Assert-Networks 'frontend' @('edge')
Pass 'Service network membership matches the isolated topology'

if ($model.volumes.'itest-postgres-data'.name -cne 'minimart-itest-postgres-data') { Stop-Validation 'PostgreSQL volume does not have the required Test name' }
$pgMounts = Get-Items $model.services.postgres.volumes
$dataMount = @($pgMounts | Where-Object { $_.target -eq '/var/lib/postgresql/data' })
$initMount = @($pgMounts | Where-Object { $_.target -eq '/docker-entrypoint-initdb.d' })
if ($dataMount.Count -ne 1 -or $dataMount[0].type -ne 'volume' -or $dataMount[0].source -cne 'itest-postgres-data') { Stop-Validation 'PostgreSQL data mount is not the dedicated Test named volume' }
if ($initMount.Count -ne 1 -or $initMount[0].type -ne 'bind' -or $initMount[0].read_only -ne $true -or $initMount[0].source -cne (Join-Path $root 'deploy\integration-test\init')) { Stop-Validation 'PostgreSQL init mount is not the expected read-only Test directory' }
if ($pgMounts.Count -ne 2) { Stop-Validation 'PostgreSQL has an unexpected additional mount' }
foreach ($service in @('catalog-service','customer-service','order-service','shipping-service','gateway','frontend')) {
    if ((Get-Items $model.services.$service.volumes).Count -ne 0) { Stop-Validation "Unexpected volume mount on $service" }
}
Pass 'Only the PostgreSQL Test volume and read-only Test init directory are mounted'

if ((Get-Items $model.services.postgres.ports).Count -ne 0) { Stop-Validation 'PostgreSQL must not publish a port' }
$published = @()
foreach ($service in $expectedServices) {
    foreach ($port in (Get-Items $model.services.$service.ports)) { $published += [pscustomobject]@{ service=$service; port=$port } }
}
if ($published.Count -ne 1 -or $published[0].service -cne 'frontend') { Stop-Validation 'Only frontend may publish a port' }
$portConfig = $published[0].port
if ($portConfig.host_ip -cne '127.0.0.1' -or [int]$portConfig.target -ne 80) { Stop-Validation 'Frontend port must bind loopback to container port 80' }
if ([int]$portConfig.published -lt 1024 -or [int]$portConfig.published -gt 65535) { Stop-Validation 'Frontend Test port is outside the allowed range' }
Pass 'Only frontend publishes a valid loopback port; PostgreSQL/backends remain private'

$expectedDbUrls = @{
    'catalog-service'='jdbc:postgresql://postgres:5432/minimart_itest_catalog_db'
    'customer-service'='jdbc:postgresql://postgres:5432/minimart_itest_customer_db'
    'order-service'='jdbc:postgresql://postgres:5432/minimart_itest_order_db'
    'shipping-service'='jdbc:postgresql://postgres:5432/minimart_itest_shipping_db'
}
foreach ($service in $expectedDbUrls.Keys) {
    if ($model.services.$service.environment.DB_URL -cne $expectedDbUrls[$service]) { Stop-Validation "DB_URL is not the expected Test database for $service" }
}
if ($model.services.frontend.environment.API_URL -cne 'http://gateway:8080') { Stop-Validation 'Frontend API_URL must use the Test Compose gateway service alias' }
Pass 'Backend DB_URL values and frontend API_URL target only Test service aliases'

foreach ($service in $expectedServices) {
    $environment = $model.services.$service.environment
    foreach ($entry in $environment.PSObject.Properties) {
        if ($entry.Name -match 'URL$' -and $entry.Name -notmatch 'PASSWORD|SECRET|TOKEN') {
            if ([string]$entry.Value -match '(?i)spacare|production|amazonaws|ec2|localhost|127\.0\.0\.1') { Stop-Validation "Unexpected external or host-local URL found in $service environment ($($entry.Name))" }
        }
    }
}
Pass 'No Production, SpaCare, localhost, or host-loopback URL in resolved service URL settings'

$envValues = @{}
$envKeysSeen = @{}
foreach ($line in Get-Content $envFile) {
    if ($line -match '^\s*#' -or $line -match '^\s*$') { continue }
    if ($line -notmatch '^([A-Z][A-Z0-9_]*)=(.*)$') { Stop-Validation 'Env file has an unsupported line; expected KEY=value (contents withheld)' }
    $key = $Matches[1]
    if ($envKeysSeen.ContainsKey($key)) { Stop-Validation "Duplicate env key is not allowed: $key" }
    $envKeysSeen[$key] = $true
    $envValues[$key] = $Matches[2]
}
$requiredEnv = @('POSTGRES_PASSWORD','CATALOG_DB_PASSWORD','CUSTOMER_DB_PASSWORD','ORDER_DB_PASSWORD','SHIPPING_DB_PASSWORD','ITEST_HTTP_PORT')
foreach ($key in $requiredEnv) { if (-not $envValues.ContainsKey($key)) { Stop-Validation "Required Test env key is missing: $key" } }
$unexpectedEnv = @($envValues.Keys | Where-Object { $_ -notin $requiredEnv })
if ($unexpectedEnv.Count -gt 0) { Stop-Validation "Unsupported env key could alter configuration: $($unexpectedEnv -join ', ')" }
if ([int]$envValues.ITEST_HTTP_PORT -ne [int]$portConfig.published) { Stop-Validation 'Resolved frontend port does not match the selected env file' }
if (-not $StaticOnly) {
    $passwords = @($requiredEnv | Where-Object { $_ -like '*PASSWORD' } | ForEach-Object { [string]$envValues[$_] })
    if (@($passwords | Where-Object { $_ -notmatch '^[A-Za-z0-9_-]{20,128}$' -or $_ -match '(?i)replace_with|change_me|example|password' }).Count -gt 0) { Stop-Validation 'A Test credential is malformed, too short, or still a placeholder' }
    if (($passwords | Sort-Object -Unique).Count -ne $passwords.Count) { Stop-Validation 'Test credentials must be distinct; values are withheld' }
    $passwordMap = @{
        POSTGRES_PASSWORD=@{ service='postgres'; key='POSTGRES_PASSWORD' }
        CATALOG_DB_PASSWORD=@{ service='postgres'; key='CATALOG_DB_PASSWORD' }
        CUSTOMER_DB_PASSWORD=@{ service='postgres'; key='CUSTOMER_DB_PASSWORD' }
        ORDER_DB_PASSWORD=@{ service='postgres'; key='ORDER_DB_PASSWORD' }
        SHIPPING_DB_PASSWORD=@{ service='postgres'; key='SHIPPING_DB_PASSWORD' }
    }
    foreach ($name in $passwordMap.Keys) {
        $serviceModel = $model.services.PSObject.Properties[$passwordMap[$name].service].Value
        $resolvedValue = $serviceModel.environment.PSObject.Properties[$passwordMap[$name].key].Value
        if ([string]$resolvedValue -cne [string]$envValues[$name]) { Stop-Validation "Resolved credential source mismatch for $name; value withheld" }
    }
    $backendPasswordMap = @{
        'catalog-service'='CATALOG_DB_PASSWORD'; 'customer-service'='CUSTOMER_DB_PASSWORD'
        'order-service'='ORDER_DB_PASSWORD'; 'shipping-service'='SHIPPING_DB_PASSWORD'
    }
    foreach ($service in $backendPasswordMap.Keys) {
        $serviceModel = $model.services.PSObject.Properties[$service].Value
        if ([string]$serviceModel.environment.DB_PASSWORD -cne [string]$envValues[$backendPasswordMap[$service]]) { Stop-Validation "Resolved DB credential source mismatch for $service; value withheld" }
    }
    Pass 'Required Test credentials are distinct and non-placeholder (values withheld)'
} else {
    if (@($requiredEnv | Where-Object { $_ -like '*PASSWORD' } | ForEach-Object { $envValues[$_] } | Where-Object { $_ -notmatch 'replace_with_unique_test_only_value' }).Count -ne 0) { Stop-Validation 'Static mode must use the committed placeholder env example' }
    Write-Output 'NOT VERIFIED: credential readiness; static mode never authorizes startup.'
}

$netstat = netstat.exe -ano -p tcp
if ($LASTEXITCODE -ne 0) { Stop-Validation 'Cannot inspect local TCP listeners; port availability is unknown' }
$listeners = @($netstat | Where-Object { $_ -match "^\s*TCP\s+\S+:$([int]$portConfig.published)\s+\S+\s+LISTENING\b" })
if ($listeners.Count -gt 0) { Stop-Validation 'Resolved Test port is already listening' }
Pass 'Resolved Test port is currently unused'

if ($StaticOnly) { Write-Output 'STATIC CONFIGURATION CHECK COMPLETE — NOT APPROVED FOR STARTUP.' }
else { Write-Output 'CONFIGURATION CHECK COMPLETE — separate approval is still required before startup.' }

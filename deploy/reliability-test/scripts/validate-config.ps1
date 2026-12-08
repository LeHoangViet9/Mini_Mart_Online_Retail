param([switch]$StaticOnly)

$ErrorActionPreference = 'Stop'
$script:Failures = [System.Collections.Generic.List[string]]::new()
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$composeFile = Join-Path $PSScriptRoot '..\docker-compose.yml'
$exampleEnv = Join-Path $PSScriptRoot '..\.env.example'
$realEnv = Join-Path $PSScriptRoot '..\.env'

function Fail([string]$Message) { [void]$script:Failures.Add($Message) }

function Check([bool]$Condition, [string]$Message) {
    if (-not $Condition) { Fail $Message }
}

function Get-Prop($Object, [string]$Name) {
    if ($null -eq $Object) { return $null }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property) { return $null }
    return $property.Value
}

function Get-EnvValues([string]$Path) {
    $values = @{}
    foreach ($line in Get-Content -LiteralPath $Path) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }
        $separator = $trimmed.IndexOf('=')
        if ($separator -lt 1) { Fail 'Environment file contains an invalid line'; continue }
        $key = $trimmed.Substring(0, $separator).Trim()
        $value = $trimmed.Substring($separator + 1).Trim().Trim('"').Trim("'")
        $values[$key] = $value
    }
    return $values
}

function Test-LoopbackPortAvailable([int]$Port) {
    $listener = $null
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
        $listener.Start()
        return $true
    } catch {
        return $false
    } finally {
        if ($listener) { $listener.Stop() }
    }
}

if (-not (Test-Path -LiteralPath $composeFile)) { Fail 'Reliability Compose file is missing' }
$envFile = if ($StaticOnly) { $exampleEnv } else { $realEnv }
$resolvedEnvFile = $null
if (-not (Test-Path -LiteralPath $envFile)) {
    Fail $(if ($StaticOnly) { 'Environment example is missing' } else { 'Reliability .env is missing' })
}

$blockedProcessVars = @(
    'RELIABILITY_POSTGRES_PASSWORD', 'REL_CATALOG_DB_PASSWORD', 'REL_CUSTOMER_DB_PASSWORD',
    'REL_ORDER_DB_PASSWORD', 'REL_SHIPPING_DB_PASSWORD', 'FAULT_PROXY_CONTROL_TOKEN'
)
$processEnvironment = [Environment]::GetEnvironmentVariables()
foreach ($name in $processEnvironment.Keys) {
    $key = [string]$name
    if ($key -match '^(?i:COMPOSE_|DOCKER_)' -or $blockedProcessVars -contains $key) {
        Fail "Inherited override is present: $key"
    }
}

$requiredEnv = @(
    'RELIABILITY_POSTGRES_PASSWORD', 'REL_CATALOG_DB_PASSWORD', 'REL_CUSTOMER_DB_PASSWORD',
    'REL_ORDER_DB_PASSWORD', 'REL_SHIPPING_DB_PASSWORD', 'FAULT_PROXY_CONTROL_TOKEN'
)
$envValues = @{}
if (Test-Path -LiteralPath $envFile) {
    $resolvedEnvFile = (Resolve-Path -LiteralPath $envFile).Path
    $envValues = Get-EnvValues $envFile
    foreach ($name in $requiredEnv) { Check ($envValues.ContainsKey($name)) "Missing required variable: $name" }
}
if (-not $StaticOnly -and $envValues.Count -gt 0) {
    $secretValues = @()
    foreach ($name in $requiredEnv) {
        $value = [string]$envValues[$name]
        if ($value.Length -lt 24 -or $value -match '(?i)(replace|placeholder|example|changeme|change_me|local_|production|spacare)') {
            Fail "Missing or placeholder Reliability-only value: $name"
        }
        $secretValues += $value
    }
    $controlToken = [string]$envValues['FAULT_PROXY_CONTROL_TOKEN']
    if ($controlToken.Length -lt 32) {
        Fail 'Fault Proxy control token must contain at least 32 characters'
    }
    if (@($secretValues | Select-Object -Unique).Count -ne $requiredEnv.Count) {
        Fail 'Reliability secrets and control token must be distinct'
    }
}

$model = $null
$pushed = $false
try {
    Push-Location $repoRoot
    $pushed = $true
    if (-not $resolvedEnvFile) { throw 'Environment file path could not be resolved' }
    $resolved = & docker compose --project-name minimart-reliability --env-file $resolvedEnvFile -f $composeFile config --format json 2>$null
    $composeExit = $LASTEXITCODE
    if ($composeExit -ne 0) {
        Fail 'Compose model resolution failed'
    } else {
        $model = ($resolved -join "`n") | ConvertFrom-Json
    }
} catch {
    Fail 'Resolved Compose model is unavailable or invalid'
} finally {
    if ($pushed) { Pop-Location }
}

if ($model) {
    Check ($model.name -eq 'minimart-reliability') 'Resolved project name mismatch'
    $expectedServices = @('postgres', 'catalog-service', 'customer-service', 'order-service', 'shipping-service', 'fault-proxy', 'gateway', 'frontend')
    $actualServices = @($model.services.PSObject.Properties.Name | Sort-Object)
    Check (($actualServices -join ',') -eq (($expectedServices | Sort-Object) -join ',')) 'Resolved service set mismatch'

    $containerNames = @{
        postgres = 'minimart-reliability-postgres'
        'catalog-service' = 'minimart-reliability-catalog-service'
        'customer-service' = 'minimart-reliability-customer-service'
        'order-service' = 'minimart-reliability-order-service'
        'shipping-service' = 'minimart-reliability-shipping-service'
        'fault-proxy' = 'minimart-reliability-fault-proxy'
        gateway = 'minimart-reliability-gateway'
        frontend = 'minimart-reliability-frontend'
    }
    foreach ($name in $expectedServices) {
        $service = Get-Prop $model.services $name
        Check ($service.container_name -eq $containerNames[$name]) "Container name mismatch: $name"
    }

    Check ($model.networks.backend.name -eq 'minimart-reliability-backend' -and $model.networks.backend.internal -eq $true) 'Backend network must be private/internal'
    Check ($model.networks.edge.name -eq 'minimart-reliability-edge') 'Edge network name mismatch'
    Check ($model.networks.backend.external -ne $true -and $model.networks.edge.external -ne $true) 'Reliability networks must not be external/shared networks'
    Check ($model.volumes.'reliability-postgres-data'.name -eq 'minimart-reliability-postgres-data') 'PostgreSQL volume name mismatch'

    foreach ($name in @('postgres', 'catalog-service', 'customer-service', 'order-service', 'shipping-service', 'fault-proxy')) {
        $service = Get-Prop $model.services $name
        Check (@($service.networks.PSObject.Properties.Name) -contains 'backend') "$name must use backend network"
        Check (@($service.networks.PSObject.Properties.Name).Count -eq 1) "$name must not join an additional network"
    }
    $frontNetworks = @($model.services.frontend.networks.PSObject.Properties.Name)
    Check ($frontNetworks.Count -eq 1 -and $frontNetworks[0] -eq 'edge') 'Frontend must belong only to edge'
    $gatewayNetworks = @($model.services.gateway.networks.PSObject.Properties.Name)
    Check (($gatewayNetworks -contains 'edge') -and ($gatewayNetworks -contains 'backend') -and $gatewayNetworks.Count -eq 2) 'Gateway must belong only to edge and backend'

    $pgMounts = @($model.services.postgres.volumes)
    $dataMount = @($pgMounts | Where-Object { $_.target -eq '/var/lib/postgresql/data' -and $_.type -eq 'volume' })
    Check ($dataMount.Count -eq 1 -and $dataMount[0].source -eq 'reliability-postgres-data') 'PostgreSQL data volume mount mismatch'
    $initMount = @($pgMounts | Where-Object { $_.target -eq '/docker-entrypoint-initdb.d' -and $_.read_only -eq $true })
    Check ($initMount.Count -eq 1 -and $pgMounts.Count -eq 2) 'PostgreSQL must have only its isolated data volume and read-only init mount'

    foreach ($name in @('postgres', 'catalog-service', 'customer-service', 'order-service', 'shipping-service', 'fault-proxy', 'gateway')) {
        $service = Get-Prop $model.services $name
        $publishedPorts = Get-Prop $service 'ports'
        Check (($null -eq $publishedPorts) -or (@($publishedPorts).Count -eq 0)) "$name must not publish host ports"
    }
    $frontendPorts = @($model.services.frontend.ports)
    Check ($frontendPorts.Count -eq 1 -and $frontendPorts[0].host_ip -eq '127.0.0.1' -and [string]$frontendPorts[0].published -eq '28080' -and [int]$frontendPorts[0].target -eq 80) 'Frontend port binding mismatch'
    if (-not (Test-LoopbackPortAvailable 28080)) { Fail 'Loopback port 28080 is in use or cannot be checked' }

    $dbUrls = @{
        'catalog-service' = 'jdbc:postgresql://postgres:5432/minimart_rel_catalog_db'
        'customer-service' = 'jdbc:postgresql://postgres:5432/minimart_rel_customer_db'
        'order-service' = 'jdbc:postgresql://postgres:5432/minimart_rel_order_db'
        'shipping-service' = 'jdbc:postgresql://postgres:5432/minimart_rel_shipping_db'
    }
    $dbUsers = @{
        'catalog-service' = 'rel_catalog'
        'customer-service' = 'rel_customer'
        'order-service' = 'rel_orders'
        'shipping-service' = 'rel_shipping'
    }
    foreach ($name in $dbUrls.Keys) {
        $service = Get-Prop $model.services $name
        Check ($service.environment.DB_URL -eq $dbUrls[$name]) "Database target mismatch: $name"
        Check ($service.environment.DB_USER -eq $dbUsers[$name]) "Database role mismatch: $name"
    }
    if ($envValues.Count -gt 0) {
        $effectiveCredentials = @{
            RELIABILITY_POSTGRES_PASSWORD = [string]$model.services.postgres.environment.POSTGRES_PASSWORD
            REL_CATALOG_DB_PASSWORD = [string]$model.services.'catalog-service'.environment.DB_PASSWORD
            REL_CUSTOMER_DB_PASSWORD = [string]$model.services.'customer-service'.environment.DB_PASSWORD
            REL_ORDER_DB_PASSWORD = [string]$model.services.'order-service'.environment.DB_PASSWORD
            REL_SHIPPING_DB_PASSWORD = [string]$model.services.'shipping-service'.environment.DB_PASSWORD
            FAULT_PROXY_CONTROL_TOKEN = [string]$model.services.'fault-proxy'.environment.FAULT_PROXY_CONTROL_TOKEN
        }
        foreach ($name in $requiredEnv) {
            Check ($effectiveCredentials[$name] -ceq [string]$envValues[$name]) "Effective Compose credential differs from selected env file: $name"
        }
    }
    $orderEnv = $model.services.'order-service'.environment
    Check ($orderEnv.CATALOG_URL -eq 'http://fault-proxy:8081') 'Order Catalog URL must use Fault Proxy'
    Check ($orderEnv.CUSTOMER_URL -eq 'http://fault-proxy:8082') 'Order Customer URL must use Fault Proxy'
    Check ($orderEnv.SHIPPING_URL -eq 'http://fault-proxy:8083') 'Order Shipping URL must use Fault Proxy'
    Check ($model.services.gateway.environment.ORDER_URL -eq 'http://fault-proxy:8084') 'Gateway Order URL must use Fault Proxy'
    Check ($model.services.gateway.environment.CATALOG_URL -eq 'http://catalog-service:8080') 'Gateway Catalog URL must remain on Reliability network'
    Check ($model.services.gateway.environment.CUSTOMER_URL -eq 'http://customer-service:8080') 'Gateway Customer URL must remain on Reliability network'
    Check ($model.services.gateway.environment.SHIPPING_URL -eq 'http://shipping-service:8080') 'Gateway Shipping URL must remain on Reliability network'
    Check ($model.services.frontend.environment.API_URL -eq 'http://gateway:8080') 'Frontend API URL mismatch'
    Check ($model.services.'fault-proxy'.environment.FAULT_PROXY_DEFAULT_FAULTS -eq 'off') 'Fault injection must default to off'
    $proxyPorts = Get-Prop $model.services.'fault-proxy' 'ports'
    Check (($null -eq $proxyPorts) -or (@($proxyPorts).Count -eq 0)) 'Fault Proxy listeners must not be public'
    $proxyExposes = @($model.services.'fault-proxy'.expose | ForEach-Object { [int]$_ } | Sort-Object)
    Check (($proxyExposes -join ',') -eq '8081,8082,8083,8084') 'Fault Proxy must expose only its four data-plane listeners'
    $proxyEnv = $model.services.'fault-proxy'.environment
    $proxyUpstreams = @{
        CATALOG_UPSTREAM = 'http://catalog-service:8080'
        CUSTOMER_UPSTREAM = 'http://customer-service:8080'
        SHIPPING_UPSTREAM = 'http://shipping-service:8080'
        ORDER_UPSTREAM = 'http://order-service:8080'
    }
    foreach ($name in $proxyUpstreams.Keys) {
        Check ((Get-Prop $proxyEnv $name) -eq $proxyUpstreams[$name]) "Fault Proxy upstream mismatch: $name"
    }
    $proxySourcePath = Join-Path $PSScriptRoot '..\fault-proxy\proxy.py'
    if (-not (Test-Path -LiteralPath $proxySourcePath)) {
        Fail 'Fault Proxy source is missing'
    } else {
        $proxySource = Get-Content -Raw -LiteralPath $proxySourcePath
        foreach ($requiredFragment in @('"catalog": (8081, "CATALOG_UPSTREAM")', '"customer": (8082, "CUSTOMER_UPSTREAM")', '"shipping": (8083, "SHIPPING_UPSTREAM")', '"order": (8084, "ORDER_UPSTREAM")', '"drop_after_success"', '"delay_after_success"', '"reset_before_forward"', '"http_503_before_forward"', 'MAX_RULE_TTL_SECONDS = 300', '"ttl_seconds"', 'CONTROL_BIND_HOST = "127.0.0.1"', 'CONTROL_PORT = 8090', 'def build_control_server(port: int = CONTROL_PORT)', 'ThreadingHTTPServer((CONTROL_BIND_HOST, port)', 'hmac.compare_digest', '_prune_expired_locked')) {
            Check ($proxySource.Contains($requiredFragment)) 'Fault Proxy route/action source does not match the validated contract'
        }
    }
    $faultCtlPath = Join-Path $PSScriptRoot '..\fault-proxy\faultctl.py'
    if (-not (Test-Path -LiteralPath $faultCtlPath)) {
        Fail 'Fault Proxy control client is missing'
    } else {
        $faultCtlSource = Get-Content -Raw -LiteralPath $faultCtlPath
        Check ($faultCtlSource.Contains('arm.add_argument("--ttl-seconds", type=int, required=True)') -and $faultCtlSource.Contains('"ttl_seconds": args.ttl_seconds')) 'Fault control client must require and send TTL'
    }

    $serialized = $model | ConvertTo-Json -Depth 80 -Compress
    Check ($serialized -notmatch '(?i)minimart-itest|minimart_(backend|postgres|catalog|customer|order|shipping)|spacare|production|prod-db|host\.docker\.internal|localhost:5432') 'Resolved model contains a forbidden environment target'
}

$pushed = $false
try {
    Push-Location $repoRoot
    $pushed = $true
    & git check-ignore --quiet -- 'deploy/reliability-test/.env'
    if ($LASTEXITCODE -ne 0) { Fail '.env is not ignored by Git' }
} catch {
    Fail 'Could not verify Git ignore status for .env'
} finally {
    if ($pushed) { Pop-Location }
}

if ($script:Failures.Count -gt 0) {
    foreach ($message in $script:Failures) { Write-Error $message -ErrorAction Continue }
    throw 'Reliability configuration validation failed; no secret values were printed.'
}

if ($StaticOnly) {
    Write-Output 'STATIC-ONLY PASS: topology resolved with .env.example; credentials are NOT VERIFIED and startup is not authorized.'
} else {
    Write-Output 'FULL VALIDATOR PASS: resolved Reliability model and checks passed; secret values were not printed.'
}

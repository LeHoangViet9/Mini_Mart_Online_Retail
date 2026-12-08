#!/usr/bin/env python3
"""Private, allowlisted HTTP fault proxy for an isolated reliability stack."""

from __future__ import annotations

import hmac
import http.client
import json
import logging
import os
import re
import socket
import struct
import threading
import time
from dataclasses import asdict, dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Callable
from urllib.parse import urlsplit


LOG = logging.getLogger("reliability-fault-proxy")
TRACE_RE = re.compile(r"^[a-f0-9]{32}$")
UUID_RE = r"[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}"
MAX_BODY_BYTES = 1_048_576
MAX_DELAY_MS = 60_000
MAX_RULE_TTL_SECONDS = 300
TOKEN_RE = re.compile(r"^[!#$%&'*+.^_`|~0-9A-Za-z-]+$")
CONTROL_BIND_HOST = "127.0.0.1"
CONTROL_PORT = 8090
UPSTREAMS = {
    "catalog": (8081, "CATALOG_UPSTREAM"),
    "customer": (8082, "CUSTOMER_UPSTREAM"),
    "shipping": (8083, "SHIPPING_UPSTREAM"),
    "order": (8084, "ORDER_UPSTREAM"),
}
BASE_ROUTES = {
    "catalog": {("POST", "/internal/reservations")},
    "customer": {("POST", "/internal/payments")},
    "shipping": {("POST", "/internal/shipments")},
    "order": {("POST", "/api/orders")},
}
RELEASE_RE = re.compile(rf"^/internal/reservations/{UUID_RE}/release$")
REFUND_RE = re.compile(rf"^/internal/payments/{UUID_RE}/refund$")
ORDER_GET_RE = re.compile(rf"^/api/orders/{UUID_RE}$")
FAULT_ACTIONS = {"drop_after_success", "delay_after_success", "reset_before_forward", "http_503_before_forward"}
HOP_HEADERS = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"}


@dataclass(frozen=True)
class FaultRule:
    rule_id: str
    route: str
    method: str
    path: str
    trace_id: str
    action: str
    ttl_seconds: int
    delay_ms: int = 0


@dataclass(frozen=True)
class ArmedRule:
    rule: FaultRule
    expires_at: float


class FaultState:
    """Atomic, one-shot rules with monotonic-clock expiry."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._rules: dict[str, ArmedRule] = {}
        self._lock = threading.Lock()
        self._clock = clock

    @staticmethod
    def route_accepts(route: str, method: str, path: str) -> bool:
        try:
            pathname = urlsplit(path).path
        except ValueError:
            return False
        if (method, pathname) in BASE_ROUTES.get(route, set()):
            return True
        return bool(
            (route == "catalog" and method == "POST" and RELEASE_RE.fullmatch(pathname))
            or (route == "customer" and method == "POST" and REFUND_RE.fullmatch(pathname))
            or (route == "order" and method == "GET" and ORDER_GET_RE.fullmatch(pathname))
        )

    def _prune_expired_locked(self, now: float) -> None:
        expired = [key for key, value in self._rules.items() if value.expires_at <= now]
        for key in expired:
            del self._rules[key]

    def arm(self, payload: dict[str, Any]) -> FaultRule:
        required = {"rule_id", "route", "method", "path", "trace_id", "action", "ttl_seconds"}
        if not isinstance(payload, dict) or not required.issubset(payload):
            raise ValueError("required rule fields including ttl_seconds are missing")
        rule_id, route = payload["rule_id"], payload["route"]
        method, path = payload["method"], payload["path"]
        trace_id, action = payload["trace_id"], payload["action"]
        ttl_seconds, delay_ms = payload["ttl_seconds"], payload.get("delay_ms", 0)
        if not isinstance(rule_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", rule_id):
            raise ValueError("invalid rule_id")
        if route not in UPSTREAMS:
            raise ValueError("invalid route")
        if method not in {"GET", "POST"}:
            raise ValueError("invalid method")
        if not isinstance(path, str) or not path.startswith("/") or "#" in path:
            raise ValueError("path must be absolute and contain no fragment")
        try:
            parsed_path = urlsplit(path)
        except ValueError as error:
            raise ValueError("invalid path") from error
        if parsed_path.path != path.split("?", 1)[0] or parsed_path.fragment:
            raise ValueError("path must be an exact path with an optional query")
        if not isinstance(trace_id, str) or not TRACE_RE.fullmatch(trace_id):
            raise ValueError("trace_id must be 32 lowercase hexadecimal characters")
        if action not in FAULT_ACTIONS:
            raise ValueError("invalid action")
        if not isinstance(ttl_seconds, int) or isinstance(ttl_seconds, bool) or not 1 <= ttl_seconds <= MAX_RULE_TTL_SECONDS:
            raise ValueError("ttl_seconds must be between 1 and 300")
        if not isinstance(delay_ms, int) or isinstance(delay_ms, bool) or not 0 <= delay_ms <= MAX_DELAY_MS:
            raise ValueError("delay_ms must be between 0 and 60000")
        if action == "delay_after_success" and delay_ms == 0:
            raise ValueError("delay_after_success requires delay_ms")
        if action != "delay_after_success" and delay_ms != 0:
            raise ValueError("delay_ms only applies to delay_after_success")
        if not self.route_accepts(route, method, path):
            raise ValueError("method/path is not allowed for the selected upstream")
        rule = FaultRule(rule_id, route, method, path, trace_id, action, ttl_seconds, delay_ms)
        matcher = (rule.route, rule.method, rule.path, rule.trace_id)
        with self._lock:
            now = self._clock()
            self._prune_expired_locked(now)
            if rule_id in self._rules:
                raise ValueError("rule_id is already armed")
            if any((item.rule.route, item.rule.method, item.rule.path, item.rule.trace_id) == matcher
                   for item in self._rules.values()):
                raise ValueError("an overlapping rule with the same route/method/path/trace is already armed")
            self._rules[rule_id] = ArmedRule(rule, now + ttl_seconds)
        return rule

    def take_match(self, route: str, method: str, path: str, trace_id: str) -> FaultRule | None:
        with self._lock:
            self._prune_expired_locked(self._clock())
            for rule_id, armed in self._rules.items():
                rule = armed.rule
                if (rule.route, rule.method, rule.path, rule.trace_id) == (route, method, path, trace_id):
                    del self._rules[rule_id]
                    return rule
        return None

    def disarm(self, rule_id: str) -> bool:
        with self._lock:
            self._prune_expired_locked(self._clock())
            return self._rules.pop(rule_id, None) is not None

    def list_rules(self) -> list[dict[str, Any]]:
        with self._lock:
            now = self._clock()
            self._prune_expired_locked(now)
            return [asdict(value.rule) | {"ttl_remaining_seconds": round(value.expires_at - now, 3)}
                    for value in self._rules.values()]


FAULTS = FaultState()


def allowed_request(route: str, method: str, path: str) -> bool:
    return FaultState.route_accepts(route, method, path)


def load_upstreams() -> dict[str, tuple[str, int, str]]:
    result = {}
    for route, (_, env_name) in UPSTREAMS.items():
        parsed = urlsplit(os.environ.get(env_name, ""))
        if parsed.scheme != "http" or not parsed.hostname or parsed.username or parsed.password or parsed.path not in ("", "/") or parsed.query or parsed.fragment:
            raise RuntimeError(f"invalid upstream configuration for {route}")
        result[route] = (parsed.hostname, parsed.port or 80, parsed.netloc)
    return result


def filtered_headers(headers: Any, outgoing: bool) -> list[tuple[str, str]]:
    connection_tokens: set[str] = set()
    for value in headers.get_all("Connection", []):
        connection_tokens.update(token.strip().lower() for token in value.split(",") if token.strip())
    blocked = HOP_HEADERS | connection_tokens | {"content-length", "host"}
    result = [(name, value) for name, value in headers.raw_items() if name.lower() not in blocked]
    if outgoing:
        result.append(("Connection", "close"))
    return result


def parse_transfer_codings(headers: Any) -> list[str]:
    """Parse Transfer-Encoding list members; parameters and unknown codings fail closed."""
    codings = []
    for value in headers.get_all("Transfer-Encoding", []):
        for member in value.split(","):
            coding = member.strip()
            if not coding or ";" in coding or not TOKEN_RE.fullmatch(coding):
                raise ValueError("invalid or parameterized transfer coding")
            codings.append(coding.lower())
    return codings


class DataHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ReliabilityProxy"
    sys_version = ""

    def log_message(self, fmt: str, *args: Any) -> None:
        LOG.info("client=%s %s", self.client_address[0], fmt % args)

    def do_GET(self) -> None:  # noqa: N802
        self.handle_data()

    def do_POST(self) -> None:  # noqa: N802
        self.handle_data()

    def handle_data(self) -> None:
        route = self.server.route_name  # type: ignore[attr-defined]
        if not allowed_request(route, self.command, self.path):
            self.send_json(404, {"reason": "FAULT_PROXY_ROUTE_NOT_ALLOWED"})
            return
        if self.headers.get("Transfer-Encoding"):
            self.send_json(400, {"reason": "CHUNKED_REQUESTS_NOT_SUPPORTED"})
            return
        content_lengths = self.headers.get_all("Content-Length", [])
        if len(content_lengths) > 1:
            self.send_json(400, {"reason": "AMBIGUOUS_CONTENT_LENGTH"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"reason": "INVALID_CONTENT_LENGTH"})
            return
        if length < 0 or length > MAX_BODY_BYTES:
            self.send_json(413, {"reason": "REQUEST_BODY_TOO_LARGE"})
            return
        body = self.rfile.read(length) if length else b""
        trace_id = self.headers.get("X-Trace-Id", "")
        rule = FAULTS.take_match(route, self.command, self.path, trace_id)
        if rule and rule.action == "reset_before_forward":
            self.audit(rule, "connection_reset_before_forward_no_downstream_request")
            self.reset_client()
            return
        if rule and rule.action == "http_503_before_forward":
            self.audit(rule, "503_before_forward_no_downstream_request")
            self.send_json(503, {"reason": "FAULT_PROXY_UPSTREAM_UNAVAILABLE"})
            return

        host, port, host_header = self.server.upstreams[route]  # type: ignore[attr-defined]
        upstream = http.client.HTTPConnection(host, port, timeout=5)
        try:
            upstream.putrequest(self.command, self.path, skip_host=True, skip_accept_encoding=True)
            for name, value in filtered_headers(self.headers, outgoing=True):
                upstream.putheader(name, value)
            if content_lengths:
                upstream.putheader("Content-Length", str(length))
            upstream.putheader("Host", host_header)
            upstream.endheaders(body if length else None)
            response = upstream.getresponse()
            response_lengths = response.headers.get_all("Content-Length", [])
            expected_response_length = None
            try:
                response_transfer = parse_transfer_codings(response.headers)
            except ValueError:
                self.reject_upstream_response(upstream, route, response.status, "UNSUPPORTED_TRANSFER_ENCODING", rule)
                return
            if len(response_lengths) > 1 or (response_lengths and response_transfer):
                self.reject_upstream_response(upstream, route, response.status, "AMBIGUOUS_UPSTREAM_RESPONSE_FRAMING", rule)
                return
            if response_transfer and response_transfer != ["chunked"]:
                self.reject_upstream_response(upstream, route, response.status, "UNSUPPORTED_TRANSFER_ENCODING", rule)
                return
            if response_lengths:
                raw_length = response_lengths[0]
                if not re.fullmatch(r"[0-9]+", raw_length.strip()):
                    self.reject_upstream_response(upstream, route, response.status, "INVALID_UPSTREAM_CONTENT_LENGTH", rule)
                    return
                normalized_length = raw_length.strip().lstrip("0") or "0"
                max_length = str(MAX_BODY_BYTES)
                if (len(normalized_length) > len(max_length)
                        or (len(normalized_length) == len(max_length) and normalized_length > max_length)):
                    self.reject_upstream_response(upstream, route, response.status, "UPSTREAM_RESPONSE_TOO_LARGE", rule)
                    return
                expected_response_length = int(normalized_length)
            response_body = response.read(MAX_BODY_BYTES + 1)
            if len(response_body) > MAX_BODY_BYTES:
                self.reject_upstream_response(upstream, route, response.status, "UPSTREAM_RESPONSE_TOO_LARGE", rule)
                return
            if expected_response_length is not None and len(response_body) != expected_response_length:
                self.reject_upstream_response(upstream, route, response.status, "INCOMPLETE_UPSTREAM_RESPONSE", rule)
                return
            status, reason = response.status, response.reason
            response_headers = filtered_headers(response.headers, outgoing=False)
            upstream.close()
        except (OSError, http.client.HTTPException, TimeoutError):
            upstream.close()
            if rule:
                self.audit(rule, "upstream_failed_without_success_response")
            self.send_json(502, {"reason": "FAULT_PROXY_UPSTREAM_UNAVAILABLE"})
            return

        if rule and 200 <= status < 300 and rule.action == "drop_after_success":
            self.audit(rule, "connection_reset_after_receiving_upstream_success_response")
            self.reset_client()
            return
        if rule and 200 <= status < 300 and rule.action == "delay_after_success":
            self.audit(rule, f"success_response_delayed_after_upstream_response:{rule.delay_ms}ms")
            time.sleep(rule.delay_ms / 1000)
        self.send_upstream(status, reason, response_headers, response_body)
        if rule:
            if not 200 <= status < 300 and rule.action in {"drop_after_success", "delay_after_success"}:
                outcome = "upstream_non_success_response_forwarded_without_after_success_fault"
            elif 200 <= status < 300 and rule.action == "delay_after_success":
                outcome = "upstream_success_response_forwarded_after_delay"
            else:
                outcome = "matched_upstream_response_forwarded"
            self.audit(rule, outcome)

    def reject_upstream_response(self, upstream: http.client.HTTPConnection, route: str,
                                 status: int, reason: str, rule: FaultRule | None) -> None:
        upstream.close()
        LOG.warning("upstream_response_rejected route=%s status=%s reason=%s", route, status, reason)
        if rule:
            self.audit(rule, f"upstream_response_rejected:{reason}")
        self.send_json(502, {"reason": reason})

    def audit(self, rule: FaultRule, outcome: str) -> None:
        LOG.warning("fault_once id=%s route=%s method=%s path=%s trace_id=%s action=%s outcome=%s",
                    rule.rule_id, rule.route, rule.method, rule.path, rule.trace_id, rule.action, outcome)

    def reset_client(self) -> None:
        self.close_connection = True
        try:
            self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
        except OSError:
            pass
        try:
            self.connection.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.connection.close()

    def send_json(self, status: int, payload: dict[str, str]) -> None:
        body = json.dumps(payload).encode()
        self.send_upstream(status, "", [("Content-Type", "application/json")], body)

    def send_upstream(self, status: int, reason: str, headers: list[tuple[str, str]], body: bytes) -> None:
        self.send_response(status, reason)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            if body:
                self.wfile.write(body)
        except OSError:
            pass
        self.close_connection = True


class DataServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address: tuple[str, int], route_name: str, upstreams: dict[str, tuple[str, int, str]]):
        self.route_name = route_name
        self.upstreams = upstreams
        super().__init__(address, DataHandler)


class ControlHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ReliabilityControl"
    sys_version = ""

    def log_message(self, fmt: str, *args: Any) -> None:
        LOG.info("control_client=%s %s", self.client_address[0], fmt % args)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/healthz":
            self.send_json(200, {"status": "UP", "faultsEnabledByDefault": False})
        elif self.authorized() and self.path == "/rules":
            self.send_json(200, {"rules": FAULTS.list_rules()})
        else:
            self.send_json(401 if not self.authorized() else 404, {"reason": "UNAUTHORIZED_OR_NOT_FOUND"})

    def do_POST(self) -> None:  # noqa: N802
        if not self.authorized():
            self.send_json(401, {"reason": "UNAUTHORIZED"})
            return
        if self.path != "/rules":
            self.send_json(404, {"reason": "NOT_FOUND"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 1 or length > 16_384 or self.headers.get("Transfer-Encoding"):
                raise ValueError("invalid rule body framing")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            rule = FAULTS.arm(payload)
        except (ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError) as error:
            self.send_json(400, {"reason": str(error)})
            return
        self.send_json(201, {"armed": asdict(rule)})

    def do_DELETE(self) -> None:  # noqa: N802
        if not self.authorized():
            self.send_json(401, {"reason": "UNAUTHORIZED"})
            return
        match = re.fullmatch(r"/rules/([A-Za-z0-9_-]{1,64})", self.path)
        if not match:
            self.send_json(404, {"reason": "NOT_FOUND"})
            return
        removed = FAULTS.disarm(match.group(1))
        self.send_json(200 if removed else 404, {"disarmed": removed})

    def authorized(self) -> bool:
        provided = self.headers.get("Authorization", "")
        expected = "Bearer " + os.environ.get("FAULT_PROXY_CONTROL_TOKEN", "")
        return hmac.compare_digest(provided, expected)

    def send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)
        self.close_connection = True


def build_control_server(port: int = CONTROL_PORT) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer((CONTROL_BIND_HOST, port), ControlHandler)
    server.daemon_threads = True
    return server


def main() -> None:
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    token = os.environ.get("FAULT_PROXY_CONTROL_TOKEN", "")
    if len(token) < 32 or re.search(r"(?i)(replace|placeholder|example|changeme)", token):
        raise SystemExit("Fault Proxy requires a non-placeholder control token of at least 32 characters")
    if os.environ.get("FAULT_PROXY_DEFAULT_FAULTS", "off").lower() != "off":
        raise SystemExit("Default fault rules must be off")
    upstreams = load_upstreams()
    servers = []
    for route, (port, _) in UPSTREAMS.items():
        server = DataServer(("0.0.0.0", port), route, upstreams)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
    control = build_control_server()
    LOG.info("started with empty one-shot rule set; faults are off; control bound to loopback")
    try:
        control.serve_forever()
    finally:
        control.server_close()
        for server in servers:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    main()

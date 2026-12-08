import http.client
import gzip
import json
import os
import socket
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import proxy
from proxy import FaultState, allowed_request, filtered_headers


TRACE = "0123456789abcdef0123456789abcdef"
ORDER_PATH = "/api/orders/11111111-2222-3333-4444-555555555555"


class HeaderBag:
    def __init__(self, pairs):
        self.pairs = pairs

    def get_all(self, name, default=None):
        result = [value for key, value in self.pairs if key.lower() == name.lower()]
        return result or default or []

    def raw_items(self):
        return list(self.pairs)


class FakeDownstreamHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length else b""
        self.server.calls.append((self.command, self.path, list(self.headers.raw_items()), body))
        mode = self.server.response_mode
        if mode == "large_content_length":
            self.send_response(202)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(proxy.MAX_BODY_BYTES + 1))
            self.end_headers()
            try:
                self.wfile.write(b"x" * (proxy.MAX_BODY_BYTES + 1))
            except OSError:
                pass
            return
        if mode == "truncated_content_length":
            self.send_response(202)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", "100")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(b"partial-upstream-body")
            self.close_connection = True
            return
        if mode == "exact_limit":
            payload = b"x" * proxy.MAX_BODY_BYTES
            self.send_response(202)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if mode == "no_content_length":
            self.send_response(202)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(b"body-without-length")
            self.close_connection = True
            return
        if mode == "large_no_content_length":
            self.send_response(202)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Connection", "close")
            self.end_headers()
            try:
                self.wfile.write(b"x" * (proxy.MAX_BODY_BYTES + 1))
            except OSError:
                pass
            self.close_connection = True
            return
        if mode == "content_encoding_gzip":
            payload = gzip.compress(b"content encoding is representation metadata")
            self.send_response(202)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if mode == "custom_transfer_encoding":
            payload = gzip.compress(b"transfer encoded body")
            self.send_response(202)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Transfer-Encoding", self.server.transfer_value)
            self.end_headers()
            self.wfile.write(f"{len(payload):X}\r\n".encode() + payload + b"\r\n0\r\n\r\n")
            return
        if mode == "large_chunked":
            self.send_response(202)
            self.send_header("Content-Type", "application/json")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            remaining = proxy.MAX_BODY_BYTES + 1
            try:
                while remaining:
                    part = b"x" * min(65_536, remaining)
                    self.wfile.write(f"{len(part):X}\r\n".encode() + part + b"\r\n")
                    remaining -= len(part)
                self.wfile.write(b"0\r\n\r\n")
            except OSError:
                pass
            return
        if mode == "chunked_response":
            self.send_response(202)
            self.send_header("Content-Type", "application/json")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            self.wfile.write(b"5\r\nhello\r\n0\r\n\r\n")
            return
        payload = json.dumps({"accepted": True, "body": body.decode()}).encode()
        self.send_response(202, "Accepted")
        self.send_header("Content-Type", "application/json")
        self.send_header("X-Multi", "one")
        self.send_header("X-Multi", "two")
        self.send_header("Set-Cookie", "a=1")
        self.send_header("Set-Cookie", "b=2")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass


class FakeDownstream(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self):
        self.calls = []
        self.response_mode = "normal"
        self.transfer_value = ""
        super().__init__(("127.0.0.1", 0), FakeDownstreamHandler)


class ProxyHarness:
    def __init__(self, route="customer"):
        self.downstream = FakeDownstream()
        self.downstream_thread = threading.Thread(target=self.downstream.serve_forever, daemon=True)
        self.downstream_thread.start()
        port = self.downstream.server_address[1]
        self.proxy_server = proxy.DataServer(("127.0.0.1", 0), route,
                                             {route: ("127.0.0.1", port, f"127.0.0.1:{port}")})
        self.proxy_thread = threading.Thread(target=self.proxy_server.serve_forever, daemon=True)
        self.proxy_thread.start()
        self.proxy_address = self.proxy_server.server_address

    def close(self):
        self.proxy_server.shutdown()
        self.proxy_server.server_close()
        self.downstream.shutdown()
        self.downstream.server_close()
        self.proxy_thread.join(timeout=2)
        self.downstream_thread.join(timeout=2)


def make_rule(state, **overrides):
    payload = {
        "rule_id": "test-rule",
        "route": "customer",
        "method": "POST",
        "path": "/internal/payments",
        "trace_id": TRACE,
        "action": "drop_after_success",
        "ttl_seconds": 30,
    }
    payload.update(overrides)
    return state.arm(payload)


class FaultProxyTests(unittest.TestCase):
    def setUp(self):
        self.original_faults = proxy.FAULTS
        proxy.FAULTS = FaultState()
        self.harnesses = []

    def tearDown(self):
        for harness in self.harnesses:
            harness.close()
        proxy.FAULTS = self.original_faults

    def harness(self, route="customer"):
        result = ProxyHarness(route)
        self.harnesses.append(result)
        return result

    def request(self, address, path="/internal/payments", body=b'{"x":1}', headers=None, timeout=2):
        connection = http.client.HTTPConnection(*address, timeout=timeout)
        connection.request("POST", path, body=body, headers=headers or {
            "Content-Type": "application/json", "X-Trace-Id": TRACE,
        })
        return connection

    def test_allowlist_preserves_query_while_restricting_routes(self):
        self.assertTrue(allowed_request("customer", "POST", "/internal/payments?source=test"))
        self.assertTrue(allowed_request("order", "GET", ORDER_PATH + "?expand=items"))
        self.assertFalse(allowed_request("catalog", "DELETE", "/internal/reservations"))
        self.assertFalse(allowed_request("shipping", "GET", "/internal/shipments"))

    def test_normal_passthrough_preserves_request_and_multiple_response_headers(self):
        harness = self.harness()
        body = b'{"id":"payload"}'
        connection = http.client.HTTPConnection(*harness.proxy_address, timeout=2)
        connection.putrequest("POST", "/internal/payments?source=unit")
        connection.putheader("Content-Type", "application/json")
        connection.putheader("X-Trace-Id", TRACE)
        connection.putheader("X-End", "one")
        connection.putheader("X-End", "two")
        connection.putheader("Content-Length", str(len(body)))
        connection.endheaders(body)
        response = connection.getresponse()
        response_body = response.read()
        self.assertEqual(response.status, 202)
        self.assertEqual(response.reason, "Accepted")
        self.assertEqual(response.getheader("Content-Type"), "application/json")
        self.assertEqual(int(response.getheader("Content-Length")), len(response_body))
        self.assertEqual(json.loads(response_body), {"accepted": True, "body": body.decode()})
        self.assertEqual(response.headers.get_all("X-Multi"), ["one", "two"])
        self.assertEqual(response.headers.get_all("Set-Cookie"), ["a=1", "b=2"])
        self.assertEqual(len(harness.downstream.calls), 1)
        method, path, headers, received_body = harness.downstream.calls[0]
        self.assertEqual((method, path, received_body), ("POST", "/internal/payments?source=unit", body))
        self.assertEqual(HeaderBag(headers).get_all("X-Trace-Id"), [TRACE])
        self.assertEqual(HeaderBag(headers).get_all("Content-Length"), [str(len(body))])
        self.assertEqual(HeaderBag(headers).get_all("Content-Type"), ["application/json"])
        self.assertEqual(HeaderBag(headers).get_all("X-End"), ["one", "two"])
        connection.close()

    def test_hop_by_hop_filter_removes_connection_tokens_and_keeps_duplicate_end_to_end_headers(self):
        outgoing = filtered_headers(HeaderBag([
            ("X-Trace-Id", TRACE), ("Connection", "keep-alive, X-Hop"),
            ("X-Hop", "remove-me"), ("X-End", "one"), ("X-End", "two"),
            ("Content-Length", "2"), ("Content-Type", "application/json"),
        ]), outgoing=True)
        self.assertEqual([v for k, v in outgoing if k == "X-End"], ["one", "two"])
        self.assertIn(("X-Trace-Id", TRACE), outgoing)
        self.assertIn(("Connection", "close"), outgoing)
        self.assertFalse(any(k.lower() in {"x-hop", "content-length"} for k, _ in outgoing))

    def test_chunked_request_is_rejected_and_chunked_response_is_decoded_and_reframed(self):
        harness = self.harness()
        client = socket.create_connection(harness.proxy_address, timeout=2)
        client.sendall(b"POST /internal/payments HTTP/1.1\r\nHost: proxy\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n3\r\nabc\r\n0\r\n\r\n")
        response_parts = []
        while True:
            part = client.recv(4096)
            if not part:
                break
            response_parts.append(part)
        raw = b"".join(response_parts)
        client.close()
        self.assertIn(b"HTTP/1.1 400", raw)
        self.assertIn(b"CHUNKED_REQUESTS_NOT_SUPPORTED", raw)
        self.assertEqual(harness.downstream.calls, [])

        harness.downstream.response_mode = "chunked_response"
        connection = self.request(harness.proxy_address)
        response = connection.getresponse()
        self.assertEqual(response.status, 202)
        self.assertEqual(response.read(), b"hello")
        self.assertEqual(response.getheader("Content-Length"), "5")
        self.assertIsNone(response.getheader("Transfer-Encoding"))
        connection.close()

    def assert_upstream_response_rejected_without_partial_body(self, harness):
        connection = self.request(harness.proxy_address, body=b"{}")
        response = connection.getresponse()
        response_body = response.read()
        self.assertEqual(response.status, 502)
        self.assertEqual(response.getheader("Content-Type"), "application/json")
        self.assertEqual(int(response.getheader("Content-Length")), len(response_body))
        self.assertEqual(json.loads(response_body)["reason"], "UPSTREAM_RESPONSE_TOO_LARGE")
        self.assertNotIn(b"xxxxxxxxxx", response_body)
        connection.close()

    def test_response_content_length_over_limit_is_rejected_before_body_read(self):
        harness = self.harness()
        harness.downstream.response_mode = "large_content_length"
        self.assert_upstream_response_rejected_without_partial_body(harness)
        self.assertEqual(len(harness.downstream.calls), 1)

    def test_truncated_content_length_response_is_not_forwarded_as_complete(self):
        harness = self.harness()
        harness.downstream.response_mode = "truncated_content_length"
        connection = self.request(harness.proxy_address, body=b"{}")
        response = connection.getresponse()
        response_body = response.read()
        self.assertEqual(response.status, 502)
        self.assertEqual(json.loads(response_body)["reason"], "INCOMPLETE_UPSTREAM_RESPONSE")
        self.assertNotIn(b"partial-upstream-body", response_body)
        connection.close()

    def test_chunked_response_over_limit_is_rejected_without_partial_body(self):
        harness = self.harness()
        harness.downstream.response_mode = "large_chunked"
        self.assert_upstream_response_rejected_without_partial_body(harness)
        self.assertEqual(len(harness.downstream.calls), 1)

    def test_response_exactly_one_mib_is_forwarded(self):
        harness = self.harness()
        harness.downstream.response_mode = "exact_limit"
        connection = self.request(harness.proxy_address, body=b"{}")
        response = connection.getresponse()
        body = response.read()
        self.assertEqual(response.status, 202)
        self.assertEqual(len(body), proxy.MAX_BODY_BYTES)
        self.assertEqual(response.getheader("Content-Length"), str(proxy.MAX_BODY_BYTES))
        self.assertEqual(body[:1], b"x")
        self.assertEqual(body[-1:], b"x")
        connection.close()

    def test_response_without_content_length_is_forwarded_with_bounded_read(self):
        harness = self.harness()
        harness.downstream.response_mode = "no_content_length"
        connection = self.request(harness.proxy_address, body=b"{}")
        response = connection.getresponse()
        body = response.read()
        self.assertEqual(response.status, 202)
        self.assertEqual(body, b"body-without-length")
        self.assertEqual(response.getheader("Content-Length"), str(len(body)))
        connection.close()

    def test_oversized_close_delimited_response_without_content_length_is_rejected(self):
        harness = self.harness()
        harness.downstream.response_mode = "large_no_content_length"
        self.assert_upstream_response_rejected_without_partial_body(harness)

    def test_multiple_transfer_codings_are_rejected_without_partial_response(self):
        for transfer_value in ("gzip, chunked", "br, chunked", "gzip, br, chunked", "chunked, gzip", "compress"):
            with self.subTest(transfer_encoding=transfer_value):
                harness = self.harness()
                harness.downstream.response_mode = "custom_transfer_encoding"
                harness.downstream.transfer_value = transfer_value
                connection = self.request(harness.proxy_address, body=b"{}")
                response = connection.getresponse()
                response_body = response.read()
                self.assertEqual(response.status, 502)
                self.assertEqual(json.loads(response_body)["reason"], "UNSUPPORTED_TRANSFER_ENCODING")
                self.assertNotIn(b"transfer encoded body", response_body)
                connection.close()

    def test_content_encoding_gzip_is_preserved_and_not_treated_as_transfer_encoding(self):
        harness = self.harness()
        harness.downstream.response_mode = "content_encoding_gzip"
        connection = self.request(harness.proxy_address, body=b"{}")
        response = connection.getresponse()
        body = response.read()
        self.assertEqual(response.status, 202)
        self.assertEqual(response.getheader("Content-Encoding"), "gzip")
        self.assertEqual(gzip.decompress(body), b"content encoding is representation metadata")
        self.assertEqual(int(response.getheader("Content-Length")), len(body))
        connection.close()

    def test_drop_after_success_resets_caller_only_after_fake_downstream_processed_once(self):
        harness = self.harness()
        proxy.FAULTS.arm({"rule_id": "drop", "route": "customer", "method": "POST",
                          "path": "/internal/payments", "trace_id": TRACE,
                          "action": "drop_after_success", "ttl_seconds": 30})
        connection = self.request(harness.proxy_address)
        with self.assertRaises((OSError, http.client.HTTPException, TimeoutError)):
            response = connection.getresponse()
            response.read()
            self.fail("caller unexpectedly received an HTTP response")
        connection.close()
        self.assertEqual(len(harness.downstream.calls), 1)
        self.assertEqual(proxy.FAULTS.list_rules(), [])

    def test_two_concurrent_requests_can_consume_one_shot_only_once(self):
        harness = self.harness()
        proxy.FAULTS.arm({"rule_id": "concurrent", "route": "customer", "method": "POST",
                          "path": "/internal/payments", "trace_id": TRACE,
                          "action": "reset_before_forward", "ttl_seconds": 30})
        start = threading.Barrier(3)
        outcomes = []

        def worker():
            start.wait()
            try:
                conn = self.request(harness.proxy_address)
                resp = conn.getresponse()
                outcomes.append(("http", resp.status))
                resp.read()
                conn.close()
            except (OSError, http.client.HTTPException, TimeoutError):
                outcomes.append(("reset", None))

        threads = [threading.Thread(target=worker) for _ in range(2)]
        for thread in threads:
            thread.start()
        start.wait()
        for thread in threads:
            thread.join(timeout=4)
        self.assertEqual(sorted(kind for kind, _ in outcomes), ["http", "reset"])
        self.assertEqual(len(harness.downstream.calls), 1)
        self.assertEqual(proxy.FAULTS.list_rules(), [])

    def test_ttl_uses_monotonic_clock_and_expired_rule_is_removed(self):
        now = [100.0]
        state = FaultState(clock=lambda: now[0])
        make_rule(state, ttl_seconds=2)
        now[0] = 101.999
        self.assertIsNotNone(state.take_match("customer", "POST", "/internal/payments", TRACE))
        self.assertIsNone(state.take_match("customer", "POST", "/internal/payments", TRACE))

        make_rule(state, rule_id="expires", ttl_seconds=2)
        now[0] = 104.0
        self.assertEqual(state.list_rules(), [])
        self.assertIsNone(state.take_match("customer", "POST", "/internal/payments", TRACE))

    def test_invalid_ttl_and_overlapping_matchers_are_rejected(self):
        state = FaultState()
        with self.assertRaises(ValueError):
            make_rule(state, ttl_seconds=0)
        with self.assertRaises(ValueError):
            make_rule(state, ttl_seconds=301)
        make_rule(state)
        with self.assertRaisesRegex(ValueError, "overlapping rule"):
            make_rule(state, rule_id="duplicate-rule", action="reset_before_forward")

    def test_delay_causes_caller_timeout_then_next_request_is_unaffected(self):
        harness = self.harness()
        proxy.FAULTS.arm({"rule_id": "delay", "route": "customer", "method": "POST",
                          "path": "/internal/payments", "trace_id": TRACE,
                          "action": "delay_after_success", "ttl_seconds": 30, "delay_ms": 150})
        connection = http.client.HTTPConnection(*harness.proxy_address, timeout=0.03)
        connection.request("POST", "/internal/payments", body=b"{}", headers={"X-Trace-Id": TRACE})
        with self.assertRaises((socket.timeout, TimeoutError, OSError)):
            response = connection.getresponse()
            response.read()
        connection.close()
        time.sleep(0.2)
        unaffected = self.request(harness.proxy_address, body=b"{}", headers={"X-Trace-Id": "f" * 32})
        response = unaffected.getresponse()
        self.assertEqual(response.status, 202)
        response.read()
        unaffected.close()
        self.assertEqual(len(harness.downstream.calls), 2)

    def test_control_api_requires_token_and_listener_binds_loopback(self):
        server = proxy.build_control_server(0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(lambda: (server.shutdown(), server.server_close(), thread.join(timeout=2)))
        self.assertEqual(server.server_address[0], "127.0.0.1")
        base = f"http://127.0.0.1:{server.server_address[1]}"
        with self.assertRaises(HTTPError) as unauthorized:
            urlopen(base + "/rules", timeout=2)
        self.assertEqual(unauthorized.exception.code, 401)

        previous = os.environ.get("FAULT_PROXY_CONTROL_TOKEN")
        os.environ["FAULT_PROXY_CONTROL_TOKEN"] = "t" * 40
        self.addCleanup(lambda: os.environ.__setitem__("FAULT_PROXY_CONTROL_TOKEN", previous)
                        if previous is not None else os.environ.pop("FAULT_PROXY_CONTROL_TOKEN", None))
        request = Request(base + "/rules", headers={"Authorization": "Bearer " + "t" * 40})
        with urlopen(request, timeout=2) as response:
            self.assertEqual(response.status, 200)
            self.assertEqual(json.loads(response.read()), {"rules": []})

        payload = json.dumps({"rule_id": "control", "route": "customer", "method": "POST",
                              "path": "/internal/payments", "trace_id": TRACE,
                              "action": "drop_after_success", "ttl_seconds": 10}).encode()
        request = Request(base + "/rules", data=payload, method="POST", headers={
            "Authorization": "Bearer " + "t" * 40, "Content-Type": "application/json"})
        with urlopen(request, timeout=2) as response:
            self.assertEqual(response.status, 201)
            self.assertEqual(json.loads(response.read())["armed"]["ttl_seconds"], 10)


if __name__ == "__main__":
    unittest.main(verbosity=2)

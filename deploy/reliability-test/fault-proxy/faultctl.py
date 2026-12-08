#!/usr/bin/env python3
"""Control the private Fault Proxy from inside its container only."""

import argparse
import json
import os
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

BASE = "http://127.0.0.1:8090"


def call(method: str, path: str, payload: dict | None = None) -> int:
    token = os.environ.get("FAULT_PROXY_CONTROL_TOKEN", "")
    if not token:
        print("control token unavailable", file=sys.stderr)
        return 2
    data = json.dumps(payload).encode() if payload is not None else None
    request = Request(BASE + path, data=data, method=method, headers={
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
    })
    try:
        with urlopen(request, timeout=5) as response:
            print(response.read().decode())
            return 0
    except HTTPError as error:
        print(json.dumps({"status": error.code, "body": error.read().decode()}), file=sys.stderr)
        return 1
    except URLError:
        print("control API unavailable", file=sys.stderr)
        return 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("list")
    arm = sub.add_parser("arm")
    for name in ("rule-id", "route", "method", "path", "trace-id", "action"):
        arm.add_argument("--" + name, required=True)
    arm.add_argument("--ttl-seconds", type=int, required=True)
    arm.add_argument("--delay-ms", type=int, default=0)
    disarm = sub.add_parser("disarm")
    disarm.add_argument("--rule-id", required=True)
    args = parser.parse_args()
    if args.command == "list":
        return call("GET", "/rules")
    if args.command == "disarm":
        return call("DELETE", "/rules/" + args.rule_id)
    payload = {
        "rule_id": args.rule_id,
        "route": args.route,
        "method": args.method,
        "path": args.path,
        "trace_id": args.trace_id,
        "action": args.action,
        "ttl_seconds": args.ttl_seconds,
        "delay_ms": args.delay_ms,
    }
    return call("POST", "/rules", payload)


if __name__ == "__main__":
    raise SystemExit(main())

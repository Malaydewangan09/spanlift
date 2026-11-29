#!/usr/bin/env python3
"""Seeds a fresh self-hosted Flagsmith with the Spanlift demo experiment and writes the keys to .env.

Usage: python3 scripts/seed.py [--api http://localhost:8000] [--env-file .env] [--no-start]
"""

import argparse
import json
import pathlib
import sys
import time
import urllib.error
import urllib.request

FEATURE = "price_cache"
CONTROL_VALUE = "control"
VARIANT_KEY = "cache"
DEFAULT_GUARDRAIL = '{"metric": "request_error", "threshold": 0.95, "min_sample": 200}'
METRICS = [
    # (event, aggregation, direction, expected_direction)
    ("request_latency_ms", "mean", "down", "decrease"),
    ("request_error", "occurrence", "down", "not_increase"),
    ("slow_request", "occurrence", "down", "not_increase"),
]


class Flagsmith:
    def __init__(self, base_url: str):
        self.base_url = base_url.rstrip("/")
        self.token = ""

    def call(self, method: str, path: str, body: object = None) -> dict:
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Token {self.token}"
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                text = resp.read().decode()
                return json.loads(text) if text else {}
        except urllib.error.HTTPError as e:
            sys.exit(f"{method} {path} failed with {e.code}: {e.read().decode()[:500]}")


def seed(fs: Flagsmith, should_start: bool) -> dict:
    user = fs.call("POST", "/api/v1/auth/users/", {
        "email": "demo@spanlift.local", "password": "price-book-demo-4417", "first_name": "Spanlift", "last_name": "Demo",
    })
    fs.token = user["key"]

    org = fs.call("POST", "/api/v1/organisations/", {"name": "Spanlift"})
    project = fs.call("POST", "/api/v1/projects/", {"name": "Price API", "organisation": org["id"]})
    env = fs.call("POST", "/api/v1/environments/", {"name": "Production", "project": project["id"]})
    env_key = env["api_key"]

    # Without this the events endpoint returns 404.
    fs.call("POST", f"/api/v1/environments/{env_key}/warehouse-connections/", {
        "warehouse_type": "postgres", "config": {"source": "flagsmith_database"},
    })
    server_key = fs.call("POST", f"/api/v1/environments/{env_key}/api-keys/", {"name": "price-api"})["key"]

    feature = fs.call("POST", f"/api/v1/projects/{project['id']}/features/", {
        "name": FEATURE, "default_enabled": True, "initial_value": CONTROL_VALUE,
        "multivariate_options": [{"type": "unicode", "string_value": VARIANT_KEY, "default_percentage_allocation": 0}],
    })
    option = fs.call("GET", f"/api/v1/projects/{project['id']}/features/{feature['id']}/mv-options/")["results"][0]
    # key is read-only on the feature endpoint, and a partial PATCH fails with KeyError 'feature', so PUT the full option.
    # Without a key Flagsmith reports variant null for this arm and the exporter drops its events.
    fs.call("PUT", f"/api/v1/projects/{project['id']}/features/{feature['id']}/mv-options/{option['id']}/", {
        "feature": feature["id"], "type": "unicode", "string_value": VARIANT_KEY,
        "default_percentage_allocation": 0, "key": VARIANT_KEY,
    })

    # Spanlift's own settings: the controller reads both with the environment key on every check.
    fs.call("POST", f"/api/v1/projects/{project['id']}/features/", {
        "name": "spanlift_autopause", "default_enabled": True,
        "description": "When off, Spanlift still checks experiments but does not pause them.",
    })
    fs.call("POST", f"/api/v1/projects/{project['id']}/features/", {
        "name": "spanlift_guardrail", "default_enabled": True, "initial_value": DEFAULT_GUARDRAIL,
        "description": "Default guardrail for experiments without one set in the workspace.",
    })

    metric_refs = []
    for event, aggregation, direction, expected in METRICS:
        metric = fs.call("POST", f"/api/v1/environments/{env_key}/experiment-metrics/", {
            "name": event, "aggregation": aggregation, "direction": direction,
            "definition": {"version": 1, "event": event},
        })
        metric_refs.append({"metric": str(metric["id"]), "expected_direction": expected})

    # Created disabled: an enabled rollout serves the split before start.
    experiment = fs.call("POST", f"/api/v1/environments/{env_key}/experiments/", {
        "feature": feature["id"], "name": "Cache the price book",
        "hypothesis": "Caching the price book makes requests faster without more errors.",
        "metrics": metric_refs,
        "experiment_rollout": {
            "enabled": False, "rollout_percentage": 100,
            "feature_state_value": {"type": "string", "value": CONTROL_VALUE},
            "multivariate_feature_state_values": [{"multivariate_feature_option": option["id"], "percentage_allocation": 50}],
        },
    })
    if should_start:
        fs.call("POST", f"/api/v1/environments/{env_key}/experiments/{experiment['id']}/start/", {})

    return {
        "FLAGSMITH_ENVIRONMENT_KEY": env_key,
        "FLAGSMITH_SERVER_KEY": server_key,
        "SPANLIFT_FEATURE": FEATURE,
        "SPANLIFT_EXPERIMENT_ID": str(experiment["id"]),
        "FLAGSMITH_ADMIN_TOKEN": fs.token,
    }


def wait_for(api: str, timeout_s: int = 180) -> None:
    """Flagsmith takes a minute or two to migrate and boot after compose starts it."""
    deadline = time.monotonic() + timeout_s
    url = api.rstrip("/") + "/health/liveness/"
    while True:
        try:
            with urllib.request.urlopen(url, timeout=5) as resp:
                if resp.status == 200:
                    return
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            pass
        if time.monotonic() > deadline:
            sys.exit(f"Flagsmith did not answer at {url} within {timeout_s}s. Check `docker compose logs flagsmith`.")
        print("waiting for Flagsmith...", flush=True)
        time.sleep(5)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--api", default="http://localhost:8000")
    parser.add_argument("--env-file", default=".env")
    # Lets load warm up on control before anyone is exposed. Start later with POST .../experiments/{id}/start/.
    parser.add_argument("--no-start", action="store_true", help="create the experiment but do not start it")
    args = parser.parse_args()

    env_file = pathlib.Path(args.env_file)
    if env_file.exists():
        sys.exit(f"{env_file} already exists. Delete it and run against a fresh Flagsmith to reseed.")
    wait_for(args.api)
    values = seed(Flagsmith(args.api), should_start=not args.no_start)
    env_file.write_text("".join(f"{k}={v}\n" for k, v in values.items()))
    env_file.chmod(0o600)
    state = "created, not started" if args.no_start else "started"
    print(f"Seeded experiment {values['SPANLIFT_EXPERIMENT_ID']} ({state}), keys written to {env_file}")


if __name__ == "__main__":
    main()

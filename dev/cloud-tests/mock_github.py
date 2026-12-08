"""Loopback-only Git Data contract experiment. Run with --self-test or --serve.
Synthetic ref/tree/commit IDs, hierarchical content-addressed trees, local fault injection, no credentials.
"""
import argparse
import base64
import hashlib
import json
import socket
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen

PREFIX = "/repos/synthetic/sync"
LIMIT = 16 * 1024 * 1024
ORIGIN = "http://127.0.0.1:3000"


def encode(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True).encode()


def oid(kind, content):
    return hashlib.sha1(kind.encode() + b" " + str(len(content)).encode() + b"\0" + content).hexdigest()


class Fixture:
    def __init__(self):
        self.lock = threading.Lock()
        self.blobs = {}
        root = oid("tree", b"")
        self.trees = {root: {}}
        self.head = oid("commit", b"initial")
        self.commits = {self.head: {"tree": root, "parents": []}}
        self.scenario = "normal"
        self.requests = []

    def store_tree(self, paths):
        rows, folders = {}, {}
        for path, sha in paths.items():
            first, slash, tail = path.partition("/")
            if slash:
                folders.setdefault(first, {})[tail] = sha
            else:
                rows[first] = {"type": "blob", "mode": "100644", "sha": sha, "size": len(self.blobs[sha])}
        for name, child in folders.items():
            if name in rows:
                raise ValueError("file-directory collision")
            rows[name] = {"type": "tree", "mode": "040000", "sha": self.store_tree(child)}
        sha = oid("tree", encode(rows))
        self.trees[sha] = rows
        return sha

    def entries(self, sha, recursive=False, prefix=""):
        for name, entry in sorted(self.trees[sha].items()):
            path = prefix + name
            yield {"path": path, **entry}
            if recursive and entry["type"] == "tree":
                yield from self.entries(entry["sha"], True, path + "/")

    def ancestors(self, sha):
        while sha in self.commits:
            yield sha
            parents = self.commits[sha]["parents"]
            if not parents:
                break
            sha = parents[0]


    def route(self, method, path, body, raw):
        if path == "/fixture/requests":
            return 200, self.requests, {}
        if self.scenario == "secondary":
            return 403, {"message": "secondary rate limit"}, {}
        if self.scenario == "retry-date":
            return 429, {"message": "rate limit"}, {"Retry-After": "Thu, 01 Jan 1970 00:03:00 GMT"}
        if self.scenario in ("bad-reset", "past-reset"):
            reset = "2e2" if self.scenario == "bad-reset" else "10"
            return 403, {"message": "rate limit"}, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": reset}
        if self.scenario == "primary":
            return 403, {"message": "rate limit"}, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "900"}
        if self.scenario == "unauthorized":
            return 401, {"message": "bad credentials"}, {}
        if self.scenario == "missing":
            return 404, {"message": "unavailable"}, {}
        if self.scenario == "limited":
            return 429, {"message": "rate limit"}, {"Retry-After": "60"}
        if self.scenario == "denied" and method != "GET":
            return 403, {"message": "insufficient contents permission"}, {}
        if method == "GET" and path == "":
            return 200, {"private": self.scenario != "public", "id": 17, "default_branch": "main"}, {}
        if method == "GET" and path == "/git/ref/heads/main":
            if self.scenario in ("empty404", "empty409", "branch404"):
                return (409 if self.scenario == "empty409" else 404), {"message": "no ref"}, {}
            return 200, {"object": {"type": "commit", "sha": self.head}}, {}
        if method == "POST" and path == "/git/blobs":
            content = (base64.b64decode(body["content"], validate=True)
                       if body.get("encoding") == "base64" else body["content"].encode())
            if len(content) > LIMIT:
                return 413, {"message": "fixture application budget"}, {}
            sha = oid("blob", content)
            self.blobs[sha] = content
            return 201, {"sha": sha}, {}
        if method == "GET" and path.startswith("/git/blobs/"):
            sha = path.split("/")[-1]
            if sha in self.blobs:
                content = self.blobs[sha]
                value = content if raw else {"encoding": "base64", "size": len(content),
                                             "content": base64.b64encode(content).decode(), "sha": sha}
                return 200, value, {}
        if method == "POST" and path == "/git/trees":
            tree = {e["path"]: e["sha"] for e in self.entries(body["base_tree"], True) if e["type"] == "blob"}
            for item in body["tree"]:
                name = item["path"]
                if item["type"] != "blob" or item["mode"] != "100644":
                    return 422, {"message": "invalid entry"}, {}
                if "content" in item:
                    if "sha" in item or self.scenario == "no-inline":
                        return 422, {"message": "invalid inline content"}, {}
                    content = item["content"].encode()
                    sha = oid("blob", content)
                    self.blobs[sha] = content
                else:
                    sha = item["sha"]
                if sha is None:
                    del tree[name]
                elif sha in self.blobs:
                    tree[name] = sha
                else:
                    return 422, {"message": "invalid entry"}, {}
            return 201, {"sha": self.store_tree(tree)}, {}
        if method == "GET" and path.startswith("/git/trees/"):
            sha, _, query = path.split("/")[-1].partition("?")
            if sha in self.trees:
                recursive = query == "recursive=1"
                rows = list(self.entries(sha, recursive))
                if recursive and self.scenario == "malformed-tree":
                    return 200, {"sha": sha, "tree": {}, "truncated": False}, {}
                truncated = recursive and self.scenario == "truncated"
                return 200, {"sha": sha, "tree": rows[:1] if truncated else rows, "truncated": truncated}, {}
        if method == "GET" and path.startswith("/compare/"):
            base, head = path.split("/")[-1].split("...")
            if base in self.commits and head in self.commits:
                if set(self.ancestors(base)).isdisjoint(self.ancestors(head)):
                    return 404, {"message": "no common ancestor"}, {}
                status = ("identical" if base == head else "ahead" if base in self.ancestors(head)
                          else "behind" if head in self.ancestors(base) else "diverged")
                return 200, {"status": status}, {}
        if method == "POST" and path == "/git/commits":
            if body["tree"] not in self.trees or len(body["parents"]) > 1 or any(p not in self.commits for p in body["parents"]):
                return 422, {"message": "invalid parent or tree"}, {}
            sha = oid("commit", encode(body))
            self.commits[sha] = body
            return 201, {"sha": sha}, {}
        if method == "GET" and path.startswith("/git/commits/"):
            sha = path.split("/")[-1]
            if sha in self.commits:
                commit = self.commits[sha]
                return 200, {"sha": sha, "tree": {"sha": commit["tree"]},
                             "parents": [{"sha": p} for p in commit["parents"]]}, {}
        if method == "PATCH" and path == "/git/refs/heads/main":
            candidate = body["sha"]
            if self.scenario in ("protected", "protected409"):
                return (409 if self.scenario == "protected409" else 422), {"message": "protected branch"}, {}
            if self.scenario == "force" and candidate in self.commits:
                self.head = candidate
                return 200, {"object": {"sha": candidate}}, {}
            if body.get("force") is not False or candidate not in self.commits:
                return 422, {"message": "invalid update"}, {}
            ancestor = candidate
            while ancestor != self.head:
                parents = self.commits[ancestor]["parents"]
                if not parents:
                    return (409 if self.scenario == "nonff409" else 422), {"message": "not a fast forward"}, {}
                ancestor = parents[0]
            self.head = candidate
            return 200, {"object": {"sha": candidate}}, {}
        return 404, {"message": "not found"}, {}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, value, headers=None):
        data = value if isinstance(value, bytes) else encode(value)
        self.send_response(status)
        self.send_header("Content-Type", "application/octet-stream" if isinstance(value, bytes) else "application/json")
        self.send_header("Content-Length", str(len(data)))
        if self.headers.get("Origin") == ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ORIGIN)
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Mock-Scenario, X-GitHub-Api-Version, Accept")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS")
            self.send_header("Access-Control-Expose-Headers", "Retry-After, X-RateLimit-Remaining, X-RateLimit-Reset")
        for name, item in (headers or {}).items():
            self.send_header(name, item)
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.reply(204, b"")

    def handle_api(self):
        if self.headers.get("Authorization") or self.headers.get("Cookie"):
            self.reply(400, {"message": "fixture takes no credentials"})
            return
        path = self.path
        if path != PREFIX and not path.startswith(PREFIX + "/"):
            self.reply(404, {"message": "unknown fixture repository"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 <= length <= 2 * LIMIT:
                self.reply(413, {"message": "fixture body limit"})
                return
            body = json.loads(self.rfile.read(length)) if length else {}
            with self.server.state.lock:
                self.server.state.scenario = self.headers.get("X-Mock-Scenario", "normal")
                state = self.server.state
                route = path[len(PREFIX):]
                if route != "/fixture/requests":
                    record = {"method": self.command, "path": route, "time": self.headers.get("X-Mock-Time")}
                    if route == "/git/trees" and self.command == "POST":
                        record["entries"] = [{"path": item["path"], "inline": "content" in item} for item in body["tree"]]
                    if self.command == "PATCH":
                        record["force"] = body.get("force")
                    state.requests.append(record)
                fault = (self.command == "PATCH" or (route == "/git/commits" and self.command == "POST"))
                if fault and state.scenario == "disconnect-before":
                    self.connection.shutdown(socket.SHUT_RDWR)
                    return
                result = state.route(self.command, route, body, "raw" in self.headers.get("Accept", ""))
                if self.command == "GET" and (route == "" or route.startswith(("/git/ref/", "/compare/"))):
                    result[2]["Cache-Control"] = "private, max-age=60"
                if fault and state.scenario == "disconnect-after":
                    self.connection.shutdown(socket.SHUT_RDWR)
                    return
        except (ValueError, KeyError, TypeError, AttributeError):
            result = 422, {"message": "invalid fixture request"}, {}
        self.reply(*result)

    do_GET = do_POST = do_PATCH = handle_api


def self_test(server):
    root = f"http://127.0.0.1:{server.server_port}{PREFIX}"
    def call(method, route, body=None, expected=200, **headers):
        request = Request(root + route, method=method, data=None if body is None else encode(body),
                          headers={"Content-Type": "application/json", **headers})
        try:
            response = urlopen(request, timeout=10)
        except HTTPError as exc:
            response = exc
        with response:
            assert response.status == expected, (method, route, response.status, HTTPStatus(expected))
            payload = response.read()
            value = json.loads(payload) if response.headers.get_content_type() == "application/json" else payload
            return value, response.headers

    parent = call("GET", "/git/ref/heads/main")[0]["object"]["sha"]
    tree = call("GET", "/git/commits/" + parent)[0]["tree"]["sha"]
    # A non-text blob above 1 MiB exercises raw/base64 reads with the same bytes.
    binary = bytes(range(256)) * 8192
    blob = call("POST", "/git/blobs", {"content": base64.b64encode(binary).decode(),
                "encoding": "base64"}, 201)[0]["sha"]
    assert call("GET", "/git/blobs/" + blob, Accept="application/vnd.github.raw+json")[0] == binary
    assert base64.b64decode(call("GET", "/git/blobs/" + blob)[0]["content"]) == binary

    def candidate(label):
        new_tree = call("POST", "/git/trees", {"base_tree": tree, "tree": [
            {"path": label, "type": "blob", "mode": "100644", "sha": blob}]}, 201)[0]["sha"]
        return call("POST", "/git/commits", {"tree": new_tree, "parents": [parent],
                    "message": label}, 201)[0]["sha"]

    first, second = candidate("first"), candidate("second")
    assert call("GET", "/git/ref/heads/main")[0]["object"]["sha"] == parent
    ref = "/git/refs/heads/main"
    call("PATCH", ref, {"sha": first, "force": False})
    call("PATCH", ref, {"sha": second, "force": False}, 422)
    assert call("GET", "/git/ref/heads/main")[0]["object"]["sha"] == first
    seen_tree = call("GET", "/git/commits/" + first)[0]["tree"]["sha"]
    assert [row["path"] for row in call("GET", "/git/trees/" + seen_tree)[0]["tree"]] == ["first"]
    call("POST", "/git/blobs", {"content": "x"}, 403, **{"X-Mock-Scenario": "denied"})
    _, headers = call("GET", "", expected=429, **{"X-Mock-Scenario": "limited"})
    assert headers["Retry-After"] == "60"
    call("POST", "/git/blobs", {"content": "x" * (LIMIT + 1)}, 413)
    _, headers = call("OPTIONS", "", expected=204, Origin=ORIGIN)
    assert headers["Access-Control-Allow-Origin"] == ORIGIN
    print("PASS: atomic ref publication, sibling conflict, rate limit, permission, large blob, budget, OPTIONS")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--self-test", action="store_true")
    mode.add_argument("--serve", action="store_true")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        server.state = Fixture()
        if args.serve:
            print(f"http://127.0.0.1:{server.server_port}{PREFIX}", flush=True)
            server.serve_forever()
        else:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                self_test(server)
            finally:
                server.shutdown()
                thread.join()

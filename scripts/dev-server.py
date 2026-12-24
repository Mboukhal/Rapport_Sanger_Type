#!/usr/bin/env python3
"""Static server for src/ with live reload (development only).

Usage: python3 scripts/dev-server.py [--port 1420] [--root src]

The server watches the frontend files and reloads the webview by itself:

* every window polls /__version (a fingerprint of the watched files);
* when the fingerprint changes, /__version answers with `reload: true` and the
  client calls `location.reload()` right away;
* the polling script never stops: a failed request is retried, a changed
  script version (this file edited) makes the client fetch the new script.

State survival: before reloading, the client stores the form in
`sessionStorage["rapport-sanger-state"]`; `app.js` restores it after the reload,
so a style or script edit does not wipe the values already entered.
"""

import argparse
import hashlib
import json
import os
import traceback

from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

DEFAULT_ROOT = "src"
WATCHED_SUFFIXES = {".html", ".css", ".js", ".png", ".svg", ".ico", ".jpg", ".jpeg", ".webp"}

# Bump when the injected script changes so open windows pick up the new one.
SCRIPT_VERSION = "rapport-sanger-dev-reload-v3"
RELOAD_SCRIPT = b"""
<script id="rapport-sanger-dev-reload">
(() => {
  const SCRIPT_ID = "rapport-sanger-dev-reload-v3";
  let version = null;
  let retry = 500;
  let misses = 0;
  const tick = async () => {
    try {
      const response = await fetch("/__version", { cache: "no-store" });
      const data = await response.json();
      if (data.script && data.script !== SCRIPT_ID) { location.reload(); return; }
      if (version !== null && data.version !== version) {
        // Cache-bust the document so the reload really refetches the files.
        const url = new URL(location.href);
        url.searchParams.set("__reload", data.version.slice(0, 8));
        location.replace(url.toString());
        return;
      }
      version = data.version;
      retry = 500;
      misses = 0;
    } catch (error) {
      // A dev server restarted by `make dev` may be briefly unreachable:
      // keep polling (never stop) and reload once it answers with a new build.
      misses += 1;
      retry = Math.min(retry * 2, 4000);
      if (misses === 6) location.reload();
    }
    setTimeout(tick, retry);
  };
  tick();
})();
</script>
"""


def snapshot(root):
    """Fingerprint of every watched file (sha1 of relative path + content).

    Content hashing keeps the fingerprint stable for unchanged files, so a
    stat/mtime change alone (touch, rewrite with identical bytes, source-map
    probe...) never triggers a reload.
    """
    digest = hashlib.sha1()
    for base, dirs, files in os.walk(root):
        dirs[:] = sorted(name for name in dirs if name not in ("node_modules", ".git"))
        for name in sorted(files):
            if os.path.splitext(name)[1].lower() not in WATCHED_SUFFIXES:
                continue
            path = os.path.join(base, name)
            try:
                with open(path, "rb") as handle:
                    content = handle.read()
            except OSError:
                continue
            relative = os.path.relpath(path, root).replace(os.sep, "/")
            digest.update(relative.encode("utf-8", "surrogateescape"))
            digest.update(b"\0")
            digest.update(content)
            digest.update(b"\0")
    return digest.hexdigest()


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    # -- request entry points ---------------------------------------------

    def do_GET(self):
        self._handle(write_body=True)

    def do_HEAD(self):
        self._handle(write_body=False)

    def _handle(self, write_body):
        """Route one request; any failure becomes a 500, never a dead server."""
        try:
            if self.path.startswith("/__version"):
                body = json.dumps(
                    {"version": snapshot(self.server.root), "script": SCRIPT_VERSION}
                ).encode()
                self._respond(body, "application/json", write_body)
            elif self.path.startswith("/__ping"):
                self._respond(b"ok", "text/plain", write_body)
            else:
                self._respond_file(write_body)
        except (BrokenPipeError, ConnectionResetError):
            pass  # client went away mid-response: nothing to report
        except Exception:
            traceback.print_exc()
            self._respond_error()

    # -- responses ---------------------------------------------------------

    def _respond(self, body, content_type, write_body, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if write_body:
            self.wfile.write(body)

    def _respond_error(self):
        try:
            self._respond(
                b"500 Internal Server Error\n", "text/plain", self.command != "HEAD", 500
            )
        except Exception:
            pass

    # -- static files ------------------------------------------------------

    def _respond_file(self, write_body):
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            path = os.path.join(path, "index.html")
        if path.lower().endswith((".html", ".htm")):
            try:
                with open(path, "rb") as handle:
                    content = handle.read()
            except OSError:
                content = None
            if content is not None:
                if b"</body>" in content:
                    content = content.replace(b"</body>", RELOAD_SCRIPT + b"</body>", 1)
                else:
                    content += RELOAD_SCRIPT
                self._respond(content, "text/html; charset=utf-8", write_body)
                return
        # Non-HTML (or missing) file: the stdlib send_head() honours
        # self.command, so a HEAD request gets headers only.
        copyfile = super().send_head()
        if copyfile is None:
            return
        try:
            if write_body:
                self.copyfile(copyfile, self.wfile)
        finally:
            copyfile.close()

    def log_message(self, fmt, *args):
        print("[dev-server] " + fmt % args, flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=1420)
    parser.add_argument("--root", default=DEFAULT_ROOT)
    options = parser.parse_args()
    root = os.path.abspath(options.root)

    os.chdir(root)
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer(("127.0.0.1", options.port), Handler)
    server.root = root
    print(f"[dev-server] http://127.0.0.1:{options.port} -> {root}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

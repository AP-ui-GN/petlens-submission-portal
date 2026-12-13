import hashlib
import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).parent))
import petlens_dl


PAYLOAD = b"walk-bytes"
DIGEST = hashlib.sha256(PAYLOAD).hexdigest()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/v1/videos?") or self.path == "/api/v1/videos":
            body = json.dumps({"data": [{"id": "VID-000001", "sha256": DIGEST, "original_filename": "walk.mp4"}]}).encode()
        elif self.path == "/api/v1/videos/VID-000001/download":
            body = json.dumps({"url": "/files/signed", "sha256": DIGEST}).encode()
        elif self.path == "/files/signed":
            body = PAYLOAD
        else:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, _format, *_args):
        return


class ClientTest(unittest.TestCase):
    def test_download_checks_sha256_and_does_not_use_google(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_address[1]
        directory = Path(os.environ.get("TMPDIR", "/tmp")) / "petlens-dl-test"
        directory.mkdir(exist_ok=True)
        try:
            os.environ["PETLENS_API_BASE"] = f"http://127.0.0.1:{port}"
            os.environ["PETLENS_API_TOKEN"] = "pl_test"
            sys.argv = ["petlens_dl.py", "--out", str(directory)]
            self.assertEqual(petlens_dl.main(), 0)
            saved = (directory / "walk.mp4").read_bytes()
            self.assertEqual(saved, PAYLOAD)
            manifest = json.loads((directory / "manifest.json").read_text())
            self.assertEqual(manifest["files"][0]["sha256"], DIGEST)
            source = Path(__file__).with_name("petlens_dl.py").read_text()
            self.assertNotIn("GOOGLE_OAUTH", source)
        finally:
            server.shutdown()


if __name__ == "__main__":
    unittest.main()

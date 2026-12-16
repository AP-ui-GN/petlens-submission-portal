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
    calls = {"files": 0}

    def do_GET(self):
        if self.path.startswith("/deny"):
            self.send_response(401)
            self.end_headers()
            return
        if self.path.startswith("/retry"):
            Handler.calls["files"] += 1
            if Handler.calls["files"] == 1:
                self.send_response(503)
                self.end_headers()
                return
        if "review_status=approved" in self.path:
            rows = [{"id": "VID-000001", "sha256": DIGEST, "original_filename": "walk.mp4"}]
        elif self.path.startswith("/api/v1/videos?"):
            rows = [
                {"id": "VID-000003", "sha256": DIGEST, "original_filename": "walk.mp4"},
                {"id": "VID-000004", "sha256": DIGEST, "original_filename": "walk.mp4"},
            ]
        elif self.path.startswith("/api/v1/videos/"):
            body = json.dumps({"url": "/files/signed", "sha256": DIGEST}).encode()
            if self.path.endswith("/bad"):
                body = json.dumps({"url": "/files/bad", "sha256": "0" * 64}).encode()
            self._send(200, body)
            return
        elif self.path in ("/files/signed", "/retry"):
            body = PAYLOAD
            self._send(200, body, "application/octet-stream")
            return
        elif self.path == "/files/bad":
            self._send(200, b"corrupt", "application/octet-stream")
            return
        elif self.path == "/files/cut":
            self.send_response(200)
            self.send_header("content-length", "10")
            self.end_headers()
            self.wfile.write(b"short")
            return
        else:
            self.send_response(404)
            self.end_headers()
            return
        self._send(200, json.dumps({"data": rows}).encode())

    def _send(self, status, body, content_type="application/json"):
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, _format, *_args):
        return


class ClientTest(unittest.TestCase):
    def setUp(self):
        Handler.calls = {"files": 0}
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_address[1]
        self.directory = Path(os.environ.get("TMPDIR", "/tmp")) / f"petlens-dl-{self.port}"
        self.directory.mkdir(exist_ok=True)
        os.environ["PETLENS_API_BASE"] = f"http://127.0.0.1:{self.port}"
        os.environ["PETLENS_API_TOKEN"] = "pl_test"

    def tearDown(self):
        self.server.shutdown()

    def test_dataset_download_checks_sha256_and_does_not_use_google(self):
        sys.argv = ["petlens_dl.py", "--out", str(self.directory), "--access", "dataset"]
        self.assertEqual(petlens_dl.main(), 0)
        self.assertEqual((self.directory / "walk.mp4").read_bytes(), PAYLOAD)
        manifest = json.loads((self.directory / "manifest.json").read_text())
        self.assertEqual(manifest["access"], "dataset")
        self.assertEqual(manifest["files"][0]["sha256"], DIGEST)
        source = Path(__file__).with_name("petlens_dl.py").read_text()
        self.assertNotIn("GOOGLE_OAUTH", source)

    def test_owner_listing_keeps_duplicate_names(self):
        sys.argv = ["petlens_dl.py", "--out", str(self.directory), "--access", "owner"]
        self.assertEqual(petlens_dl.main(), 0)
        self.assertTrue((self.directory / "walk.mp4").exists())
        self.assertTrue((self.directory / "VID-000004__walk.mp4").exists())

    def test_refuses_to_overwrite_an_existing_file(self):
        (self.directory / "walk.mp4").write_bytes(b"keep")
        with self.assertRaises(RuntimeError):
            petlens_dl.stream_download(
                os.environ["PETLENS_API_BASE"],
                "pl_test",
                "/files/signed",
                str(self.directory / "walk.mp4"),
                DIGEST,
            )
        self.assertEqual((self.directory / "walk.mp4").read_bytes(), b"keep")

    def test_checksum_mismatch_does_not_keep_the_file(self):
        destination = self.directory / "bad.bin"
        with self.assertRaises(RuntimeError):
            petlens_dl.stream_download(os.environ["PETLENS_API_BASE"], "pl_test", "/files/bad", str(destination), "0" * 64)
        self.assertFalse(destination.exists())

    def test_unauthorized_response_is_an_error(self):
        with self.assertRaises(Exception):
            petlens_dl.request_json(os.environ["PETLENS_API_BASE"], "pl_test", "/deny")

    def test_incomplete_download_is_rejected(self):
        destination = self.directory / "cut.bin"
        with self.assertRaises(RuntimeError):
            petlens_dl.stream_download(os.environ["PETLENS_API_BASE"], "pl_test", "/files/cut", str(destination), None)
        self.assertFalse(destination.exists())

    def test_retries_a_temporary_failure(self):
        destination = self.directory / "retry.bin"
        petlens_dl.stream_download(os.environ["PETLENS_API_BASE"], "pl_test", "/retry", str(destination), DIGEST)
        self.assertEqual(destination.read_bytes(), PAYLOAD)
        self.assertGreaterEqual(Handler.calls["files"], 2)


if __name__ == "__main__":
    unittest.main()

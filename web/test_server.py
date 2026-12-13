import os
import tempfile
import unittest
from pathlib import Path

import base64
from aiohttp.test_utils import AioHTTPTestCase

import server


class Dashboard(AioHTTPTestCase):
    async def get_application(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.frame = Path(self.temp.name) / "snapshot.json"
        password = os.urandom(16).hex()
        self.auth = "Basic " + base64.b64encode(f"maplisor:{password}".encode()).decode()
        return server.application(self.frame, password, False)

    async def test_access(self):
        for path in ("/", "/api/live"):
            for headers in ({}, {"Authorization": "Basic invalid"}):
                self.assertEqual((await self.client.get(path, headers=headers)).status, 401)
        self.assertEqual((await self.client.post("/api/live", headers={"Authorization": self.auth})).status, 405)
        page = await self.client.get("/", headers={"Authorization": self.auth})
        self.assertEqual(page.status, 200)
        self.assertIn("/api/live", await page.text())
        self.assertEqual(page.headers["Cache-Control"], "no-store")

    async def test_frames(self):
        async def fetch():
            return await self.client.get("/api/live", headers={"Authorization": self.auth})
        self.assertEqual((await fetch()).status, 503)
        self.frame.write_text('{"second":9}')
        self.assertEqual((await (await fetch()).json())["snapshot"]["second"], 9)
        os.utime(self.frame, (1, 1))
        self.assertEqual((await fetch()).status, 503)

    def test_location(self):
        raw = dict(ip="8.8.8.8", country="SG", city="Singapore", loc="1.29,103.85")
        self.assertEqual(server.location(raw)["coords"], [103.85, 1.29])
        for bad in (dict(ip="127.0.0.1"), dict(loc="nan,0"), dict(country="?")):
            with self.assertRaises(ValueError):
                server.location(raw | bad)

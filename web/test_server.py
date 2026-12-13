import os
import tempfile
import unittest
from pathlib import Path

import base64
from aiohttp.test_utils import AioHTTPTestCase

import server


class Cities(unittest.TestCase):
    def test_city_resolution(self):
        record = {"country": {"iso_code": "CN"}, "city": {"names": {"en": "Shanghai"}},
                  "location": {"longitude": 121.47, "latitude": 31.23}}
        city = server.city_record(record)
        self.assertEqual(city["coords"], [121.47, 31.23])
        self.assertEqual(city["country"], "CN")
        self.assertIsNone(server.city_record({"country": record["country"]}))
        self.assertIsNone(server.city_record(record | {"location": {"longitude": 300, "latitude": 1}}))
        self.assertIsNone(server.city_record(None))


class PrivateProxy(AioHTTPTestCase):
    async def get_application(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        frame = Path(temp.name) / "snapshot.json"
        frame.write_text('{"second":1,"flows":[]}')
        return server.application(frame, None, False, proxy_host="node.example:6080")

    async def test_no_password(self):
        headers = {"Host": "node.example:6080"}
        for path in ("/", "/api/live"):
            self.assertEqual((await self.client.get(path)).status, 403)
            for extra in ({}, {"Authorization": "Basic invalid"}):
                response = await self.client.get(path, headers=headers | extra)
                self.assertEqual(response.status, 200)
                self.assertNotIn("WWW-Authenticate", response.headers)
        headers["Sec-Fetch-Site"] = "cross-site"
        self.assertEqual((await self.client.get("/api/live", headers=headers)).status, 403)

    def test_explicit_mode_required(self):
        for password in (None, ""):
            with self.assertRaises(ValueError):
                server.application(None, password, False)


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

    def test_service_lookup(self):
        sockets = """udp UNCONN 0 0 0.0.0.0:41641 0.0.0.0:* cgroup:/system.slice/tailscaled.service
udp UNCONN 0 0 0.0.0.0:41641 0.0.0.0:* cgroup:/system.slice/tailscaled.service
tcp ESTAB 0 0 [::ffff:10.0.0.1]:1234 [::ffff:192.0.2.1]:443 cgroup:/user.slice/demo.service"""
        udp = dict(app="未识别应用", protocol="UDP", local="10.0.0.1", source=41641,
                   ip="192.0.2.1", port=443, age=0)
        tcp = dict(udp, protocol="TCP", source=1234)
        rows = [udp.copy(), tcp.copy(), dict(tcp, ip="192.0.2.2"), dict(udp, app="native"),
                dict(udp, protocol="TCP"), dict(udp, source=5000)]
        server.attribute(dict(second=12, flows=rows), sockets, {})
        self.assertEqual([r["app"] for r in rows],
                         ["tailscaled", "demo", "未识别应用", "native", "未识别应用", "未识别应用"])
        self.assertEqual(rows[0]["attribution"], "systemd")
        self.assertNotIn("system.slice", str(rows))

    def test_reuse_and_conflicts(self):
        line = "udp UNCONN 0 0 [::]:8000 [::]:* cgroup:/system.slice/one.service"
        row = dict(app="未识别应用", protocol="UDP", local="::1", source=8000,
                   ip="2001:db8::2", port=53, age=0)
        def apply(second, age, sockets, cache):
            copy = dict(row, age=age)
            cache = server.attribute(dict(second=second, flows=[copy]), sockets, cache)
            return copy["app"], cache
        _, cache = apply(8, 0, line, {})
        other = line.replace("one.service", "two.service")
        self.assertEqual(apply(11, 3, other, cache)[0], "one")
        self.assertEqual(apply(11, 3, line, {})[0], "未识别应用")
        self.assertEqual(apply(11, 0, line + "\n" + other, cache)[0], "未识别应用")
        self.assertEqual(apply(11, 0, "", cache)[0], "未识别应用")
        self.assertEqual(apply(11, 0, other, cache)[0], "two")

    async def test_service_frame(self):
        from unittest.mock import patch
        fake = "tcp ESTAB 0 0 10.0.0.1:1234 192.0.2.2:443 cgroup:/system.slice/demo.service"
        self.frame.write_text('{"second":1,"flows":[{"app":"未识别应用","protocol":"TCP",'
                              '"local":"10.0.0.1","source":1234,"ip":"192.0.2.2","port":443,"age":0}]}')
        with patch.object(server, "read_sockets", return_value=fake, create=True):
            response = await self.client.get("/api/live", headers={"Authorization": self.auth})
            frame = (await response.json())["snapshot"]
            self.assertEqual(frame["flows"][0]["app"], "demo")
            self.assertNotIn("demo", self.frame.read_text())

    def test_location(self):
        raw = dict(ip="8.8.8.8", country="SG", city="Singapore", loc="1.29,103.85")
        self.assertEqual(server.location(raw)["coords"], [103.85, 1.29])
        for bad in (dict(ip="127.0.0.1"), dict(loc="nan,0"), dict(country="?")):
            with self.assertRaises(ValueError):
                server.location(raw | bad)

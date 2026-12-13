"""Read-only Maplisor frontend. Run separately from the collector."""
import argparse
import base64
import asyncio
import contextlib
import hashlib
import hmac
from functools import lru_cache
import ipaddress
import json
import logging
import os
import re
import subprocess
import time
from pathlib import Path

from aiohttp import ClientError, ClientSession, ClientTimeout, web


def location(raw):
    ip = ipaddress.ip_address(raw["ip"])
    lat, lon = map(float, raw["loc"].split(","))
    if not (ip.is_global and -90 <= lat <= 90 and -180 <= lon <= 180
            and re.fullmatch("[A-Z]{2}", raw["country"])):
        raise ValueError("Invalid server location")
    return dict(ip=str(ip), country=raw["country"], city=str(raw.get("city", ""))[:80],
                coords=[lon, lat])


def endpoint(value):
    host, port = value.rsplit(":", 1)
    host = host.strip("[]").split("%", 1)[0]
    if host != "*":
        addr = ipaddress.ip_address(host)
        host = str(getattr(addr, "ipv4_mapped", None) or addr)
    return host, int(port) if port != "*" else None


def socket_services(text):
    owners = {}
    for line in text.splitlines():
        fields = line.split()
        if len(fields) < 6 or fields[0] not in ("tcp", "udp"):
            continue
        try:
            local, source = endpoint(fields[4])
            peer, port = endpoint(fields[5])
        except ValueError:
            continue
        if not port:
            if fields[:2] != ["udp", "UNCONN"]:
                continue
            peer = None
        # A socket with an unknown owner also makes a shared binding ambiguous.
        match = re.search(r" cgroup:/\S*/([a-zA-Z0-9_.@-]{1,240})\.service(?:\s|$)", line)
        key = (fields[0].upper(), local, source, peer, port)
        owners.setdefault(key, set()).add(match[1] if match else None)
    return owners


def attribute(frame, text, previous):
    owners = socket_services(text)
    current = {}
    for row in frame.get("flows", []):
        if row["app"] != "未识别应用" or row["protocol"] not in ("TCP", "UDP"):
            continue
        proto, local, source, peer, port = key = tuple(
            row[k] for k in ("protocol", "local", "source", "ip", "port"))
        activity = (key, frame["second"] - row["age"])
        if row["age"]:
            if activity in previous:
                current[activity] = previous[activity]
                row.update(app=previous[activity], attribution="systemd")
            continue
        names = owners.get(key)
        if not names and proto == "UDP":
            wildcard = "::" if ":" in local else "0.0.0.0"
            names = set().union(*(owners.get((proto, host, source, None, None), ())
                                  for host in (local, wildcard, "*")))
        if names and len(names) == 1 and (name := next(iter(names))):
            current[activity] = name
            row.update(app=name, attribution="systemd")
    return current


def read_sockets():
    try:
        return subprocess.run(["/usr/bin/ss", "-HOnatu", "--cgroup"], timeout=0.6,
                              check=True, capture_output=True, text=True, errors="replace").stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def city_record(record):
    """Only plot cities with a name, country and valid coordinates."""
    try:
        country = record["country"]["iso_code"]
        names = record["city"]["names"]
        name = (names.get("zh-CN") or names.get("en") or "").strip()
        lon, lat = (float(record["location"][k]) for k in ("longitude", "latitude"))
        if (name and re.fullmatch("[A-Z]{2}", country) and
                -180 <= lon <= 180 and -90 <= lat <= 90):
            return {"country": country, "name": name[:90], "coords": [lon, lat]}
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
        pass
    return None


class Cities:
    def __init__(self, path):
        import maxminddb  # Optional: country-only installations need no extra dependency.
        self.reader = maxminddb.open_database(str(path))

    @lru_cache(maxsize=8192)
    def lookup(self, address):
        try:
            if not ipaddress.ip_address(address).is_global:
                return None
            city = city_record(self.reader.get(address))
        except (ValueError, OSError):
            return None
        if not city:
            return None
        digest = hashlib.sha256(json.dumps(city).encode()).hexdigest()[:16]
        return city["country"] + "_" + digest, city

    def enrich(self, data):
        points = {}
        for flow in data.get("flows", []):
            if flow.get("region") == "local":
                continue
            result = self.lookup(flow.get("ip", ""))
            if result:
                key, city = result
                points[key] = city
                flow["cityKey"] = key
        data["cities"] = points


class Frames:
    """Share one lookup per capture frame, even with multiple browsers."""
    def __init__(self, path, cities=None):
        self.cities = cities
        self.path = path
        self.lock = asyncio.Lock()
        self.stamp = None
        self.data = {}
        self.previous = {}

    async def latest(self):
        async with self.lock:
            with self.path.open("rb") as source:
                stat = os.fstat(source.fileno())
                if time.time() - stat.st_mtime > 10:
                    raise ValueError("stale capture")
                stamp = (stat.st_ino, stat.st_mtime_ns)
                if stamp == self.stamp:
                    return self.data
                data = json.load(source)
            if data.get("second", 0) <= self.data.get("second", 0):
                self.previous.clear()
            if data.get("flows") and not data.get("offline"):
                text = await asyncio.to_thread(read_sockets)
                self.previous = attribute(data, text, self.previous)
            else:
                self.previous.clear()
            if self.cities:
                await asyncio.to_thread(self.cities.enrich, data)
            self.stamp, self.data = stamp, data
            return data

    async def monitor(self, app):
        # Sample even without viewers: the 60 s window outlives many sockets.
        async def sample():
            while True:
                with contextlib.suppress(OSError, ValueError, KeyError, TypeError):
                    await self.latest()
                await asyncio.sleep(0.25)
        task = asyncio.create_task(sample())
        try:
            yield
        finally:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task


def document():
    ui = Path(__file__).resolve().parents[1] / "src/maplisor/ui"
    template = (ui / "index.html").read_text(encoding="utf8")
    template = template.replace("default-src 'none';", "default-src 'none'; connect-src 'self';")
    css = (ui / "style.css").read_text(encoding="utf8")
    scripts = [ui / (name + ".js") for name in ("assets", "regions", "chart", "map")]
    scripts.extend([Path(__file__).with_name("live.js"), ui / "dashboard.js"])
    js = "\n".join(path.read_text(encoding="utf8") for path in scripts)
    return f"{template}<style>{css}</style><script>{js}</script></body></html>"


def application(frame, password, locate, city_db=None, *, proxy_host=None):
    expected = None
    if proxy_host is not None:
        if password is not None or not re.fullmatch(r"[a-zA-Z0-9.-]+(?::[0-9]{1,5})?", proxy_host):
            raise ValueError("Specify only the trusted proxy host[:port] for passwordless access")
    else:
        if not password or len(password) < 16:
            raise ValueError("Use at least 16 characters for the dashboard password")
        expected = b"Basic " + base64.b64encode(b"maplisor:" + password.encode("ascii"))
    html = document()
    origin = None

    async def refresh_location():
        nonlocal origin
        async with ClientSession(timeout=ClientTimeout(total=6)) as session:
            while True:
                try:
                    async with session.get("https://ipinfo.io/json", allow_redirects=False) as r:
                        r.raise_for_status()
                        origin = location(await r.json())
                except (ClientError, asyncio.TimeoutError, ValueError, TypeError, KeyError, AttributeError):
                    logging.warning("Server IP lookup unavailable; keeping previous location")
                await asyncio.sleep(21600 if origin else 300)

    async def lifespan(app):
        task = asyncio.create_task(refresh_location())
        try:
            yield
        finally:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task

    @web.middleware
    async def guard(request, handler):
        if proxy_host is not None:
            if request.headers.get("Host", "").lower() != proxy_host.lower():
                raise web.HTTPForbidden()
        elif expected is None or not hmac.compare_digest(request.headers.get("Authorization", "").encode(), expected):
            raise web.HTTPUnauthorized(headers={"WWW-Authenticate": 'Basic realm="Maplisor"'})
        if request.path == "/api/live" and request.headers.get("Sec-Fetch-Site", "none") not in ("same-origin", "none"):
            raise web.HTTPForbidden()
        response = await handler(request)
        response.headers.update({"Cache-Control": "no-store", "X-Frame-Options": "DENY",
                                 "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"})
        response.enable_compression()
        return response

    async def index(request):
        return web.Response(text=html, content_type="text/html")

    async def live(request):
        try:
            data = await frames.latest()
        except (OSError, ValueError, KeyError, TypeError) as error:
            raise web.HTTPServiceUnavailable() from error
        return web.json_response({"snapshot": data, "origin": origin})

    app = web.Application(middlewares=[guard])
    frames = Frames(frame, Cities(city_db) if city_db else None)
    app.cleanup_ctx.append(frames.monitor)
    if locate:
        app.cleanup_ctx.append(lifespan)
    app.router.add_get("/", index)
    app.router.add_get("/api/live", live)
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web-dir", type=Path, required=True)
    access = parser.add_mutually_exclusive_group(required=True)
    access.add_argument("--password-file", type=Path)
    access.add_argument("--no-auth-host", metavar="HOST[:PORT]",
                        help="Disable Basic auth behind a private proxy preserving this Host header")
    parser.add_argument("--port", type=int, default=6080)
    parser.add_argument("--locate", action="store_true", help="Look up server IP via ipinfo.io")
    args = parser.parse_args()
    password = args.password_file.read_text().strip() if args.password_file else None
    app = application(args.web_dir / "snapshot.json", password, args.locate,
                      os.environ.get("MAPLISOR_CITY_DB"), proxy_host=args.no_auth_host)
    web.run_app(app, host="127.0.0.1", port=args.port, access_log=None)

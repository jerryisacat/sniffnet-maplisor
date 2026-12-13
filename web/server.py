"""Authenticated, read-only Maplisor frontend. Run separately from the collector."""
import argparse
import base64
import asyncio
import contextlib
import hmac
import ipaddress
import json
import logging
import re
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


def document():
    ui = Path(__file__).resolve().parents[1] / "src/maplisor/ui"
    template = (ui / "index.html").read_text(encoding="utf8")
    template = template.replace("default-src 'none';", "default-src 'none'; connect-src 'self';")
    css = (ui / "style.css").read_text(encoding="utf8")
    scripts = [ui / (name + ".js") for name in ("assets", "regions", "chart", "map")]
    scripts.extend([Path(__file__).with_name("live.js"), ui / "dashboard.js"])
    js = "\n".join(path.read_text(encoding="utf8") for path in scripts)
    return f"{template}<style>{css}</style><script>{js}</script></body></html>"


def application(frame, password, locate):
    if len(password) < 16:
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
        if not hmac.compare_digest(request.headers.get("Authorization", "").encode(), expected):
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
            if time.time() - frame.stat().st_mtime > 10:
                raise web.HTTPServiceUnavailable()
            data = json.loads(frame.read_bytes())
        except (OSError, ValueError) as error:
            raise web.HTTPServiceUnavailable() from error
        return web.json_response({"snapshot": data, "origin": origin})

    app = web.Application(middlewares=[guard])
    if locate:
        app.cleanup_ctx.append(lifespan)
    app.router.add_get("/", index)
    app.router.add_get("/api/live", live)
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web-dir", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--port", type=int, default=6080)
    parser.add_argument("--locate", action="store_true", help="Look up server IP via ipinfo.io")
    args = parser.parse_args()
    app = application(args.web_dir / "snapshot.json", args.password_file.read_text().strip(), args.locate)
    web.run_app(app, host="127.0.0.1", port=args.port, access_log=None)

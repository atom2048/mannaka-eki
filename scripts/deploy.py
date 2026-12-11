#!/usr/bin/env python3
"""Deploy mannaka-eki Worker via Cloudflare API (custom.cloudflare connector).

Inlines public/index.html into src/index.js, PUTs the Worker script,
then attaches the custom domain mannaka.yunedia.com.
The API token is never read here; a surrogate is swapped by the runtime.
"""
import json
import pathlib
import sys
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

BASE = "https://api.cloudflare.com/client/v4"
ACCOUNT = "bcfe08aa0c948734fe28c1b99e977b43"
ZONE = "96015ab5e625d07d8f2c9c5c88b737e9"
SCRIPT = "mannaka-eki"
HOSTNAME = "mannaka.yunedia.com"
ROOT = pathlib.Path(__file__).resolve().parent.parent


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def call(method, path, data=None, content_type="application/json"):
    req = urllib.request.Request(BASE + path, data=data, method=method)
    req.add_header("Content-Type", content_type)
    add_surrogate_to_request(req, "custom.cloudflare", allowed_hosts=["api.cloudflare.com"])
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(req, timeout=120) as resp:
            return read_json_response(resp)
    except urllib.error.HTTPError as e:
        try:
            return read_json_response(e)
        except Exception:
            return {"success": False, "errors": [{"message": f"HTTP {e.code}"}]}


def build_module() -> str:
    import base64

    html = (ROOT / "public/index.html").read_text(encoding="utf-8")
    src = (ROOT / "src/index.js").read_text(encoding="utf-8")
    needle = 'import HTML from "../public/index.html";'
    assert needle in src, "import line not found in src/index.js"
    src = src.replace(needle, "const HTML = " + json.dumps(html, ensure_ascii=False) + ";")
    og_needle = 'import OG_JPG_B64 from "../public/og.jpg";'
    assert og_needle in src, "og import line not found in src/index.js"
    og_b64 = base64.b64encode((ROOT / "public/og.jpg").read_bytes()).decode()
    return src.replace(og_needle, "const OG_JPG_B64 = " + json.dumps(og_b64) + ";")


def deploy_script():
    module = build_module()
    metadata = {"main_module": "index.js", "compatibility_date": "2026-12-01"}
    boundary = "----mannaka" + uuid.uuid4().hex
    parts = []
    parts.append(
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="metadata"\r\n'
        "Content-Type: application/json\r\n\r\n"
        + json.dumps(metadata)
        + "\r\n"
    )
    parts.append(
        f"--{boundary}\r\n"
        'Content-Disposition: form-data; name="index.js"; filename="index.js"\r\n'
        "Content-Type: application/javascript+module\r\n\r\n"
        + module
        + "\r\n"
    )
    parts.append(f"--{boundary}--\r\n")
    body = "".join(parts).encode("utf-8")
    out = call(
        "PUT",
        f"/accounts/{ACCOUNT}/workers/scripts/{SCRIPT}",
        data=body,
        content_type=f"multipart/form-data; boundary={boundary}",
    )
    print("deploy script:", json.dumps(out, ensure_ascii=False)[:800])
    return out.get("success")


def attach_domain():
    payload = {
        "hostname": HOSTNAME,
        "service": SCRIPT,
        "zone_id": ZONE,
        "environment": "production",
    }
    out = call(
        "PUT",
        f"/accounts/{ACCOUNT}/workers/domains",
        data=json.dumps(payload).encode(),
    )
    print("attach domain:", json.dumps(out, ensure_ascii=False)[:800])
    return out.get("success")


if __name__ == "__main__":
    if not deploy_script():
        sys.exit(1)
    if not attach_domain():
        sys.exit(1)
    print("OK https://" + HOSTNAME)

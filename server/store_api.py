#!/usr/bin/env python3
"""NusaBay Store, voucher, QRIS order, VIP entitlement and game-data manifest helper.
Pure stdlib + vendored pure-Python `qrcode` for QR matrix generation.
All data lives in JSON files next to server.py so web/bot/admin API can edit it live.
"""
import hashlib
import json
import os
import secrets
import sys
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
_VENDOR = ROOT_DIR / "vendor"
if str(_VENDOR) not in sys.path:
    sys.path.insert(0, str(_VENDOR))

# The admin token is no longer baked into the source: the previous value was
# committed to a public repo and has been rotated. Set NUSABAY_ADMIN_TOKEN in
# the environment (or store_config.json) for a real deployment. An empty
# default means an unconfigured instance rejects every admin call instead of
# accepting a known leaked token.
DEFAULT_ADMIN_TOKEN = ""
PAID_STATES = {"paid", "settled", "settlement", "success", "successful", "completed", "capture", "paid_offline", "sukses"}

DEFAULT_PRODUCTS = [
    {
        "id": "vip-7",
        "name": "VIP 7 Hari",
        "description": "Akses VIP NusaBay 7 hari + download data game GTA V 21 GB langsung dari aplikasi.",
        "price": 10000,
        "compareAtPrice": 15000,
        "currency": "IDR",
        "kind": "vip",
        "durationDays": 7,
        "badge": "HEMAT",
        "features": ["Download GTA V 21 GB", "Badge VIP", "Prioritas update resource"],
        "active": True,
        "stock": None,
        "sort": 1,
    },
    {
        "id": "vip-30",
        "name": "VIP 30 Hari",
        "description": "Paket favorit. Akses VIP 30 hari + download data game GTA V 21 GB.",
        "price": 25000,
        "compareAtPrice": 35000,
        "currency": "IDR",
        "kind": "vip",
        "durationDays": 30,
        "badge": "POPULER",
        "features": ["Download GTA V 21 GB", "Badge VIP", "Akses semua update"],
        "active": True,
        "stock": None,
        "sort": 2,
    },
    {
        "id": "vip-90",
        "name": "VIP 90 Hari",
        "description": "Hemat lebih banyak untuk 3 bulan akses VIP + data game.",
        "price": 60000,
        "compareAtPrice": 90000,
        "currency": "IDR",
        "kind": "vip",
        "durationDays": 90,
        "badge": "TERLARIS",
        "features": ["Download GTA V 21 GB", "Badge VIP", "Semua fitur VIP"],
        "active": True,
        "stock": None,
        "sort": 3,
    },
]

DEFAULT_VOUCHERS = []

DEFAULT_CONFIG = {
    "adminToken": DEFAULT_ADMIN_TOKEN,
    "storeName": "NusaBay Store",
    "currency": "IDR",
    "orderTtlSeconds": 900,
    "qris": {
        "enabled": False,
        "mode": "manual",  # manual | static_qris | gateway
        "merchantName": "NusaBay",
        "merchant_qris": "",
        "fallbackPayload": "",
        "gateway_url": "",
        "gateway_api_key": "",
        "gateway_method": "POST",
        "gateway_payload_template": "",
        "callback_url": "",
        "webhook_secret": "",
        "qr_image_url_template": "",
        "instructions": "Scan QRIS lalu selesaikan pembayaran. Status akan otomatis dicek.",
    },
}

DEFAULT_GAMEDATA = {
    "version": 1,
    "label": "GTA V Game Data",
    "description": "Data game GTA V lengkap (±21 GB) untuk engine NusaBay.",
    "estimatedBytes": 21474836480,
    "totalBytes": 0,
    "requiredVip": True,
    "dest": "GTAV",
    "baseUrl": "",
    "files": [],
    "updatedAt": 0,
}


def parse_ts(value):
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        x = float(value)
        if x > 1e12:
            x /= 1000.0
        return int(x)
    s = str(value).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        return int(datetime.fromisoformat(s).timestamp())
    except Exception:
        try:
            return int(float(s))
        except Exception:
            return None


def _tlv(tag, value):
    return f"{tag}{len(value):02d}{value}"


def _parse_tlv(payload):
    out = []
    i = 0
    n = len(payload)
    while i + 4 <= n:
        tag = payload[i:i + 2]
        ln_s = payload[i + 2:i + 4]
        if not ln_s.isdigit():
            break
        ln = int(ln_s)
        val = payload[i + 4:i + 4 + ln]
        if len(val) != ln:
            break
        out.append((tag, val))
        i += 4 + ln
    return out


def crc16_ccitt(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc


def dynamic_qris(static_payload: str, amount: int) -> str:
    """Take a static QRIS payload and return a dynamic QRIS payload with tag 54 = amount."""
    s = (static_payload or "").strip()
    if not s:
        return ""
    fields = [(t, v) for t, v in _parse_tlv(s) if t not in ("54", "63")]
    amount_s = str(int(max(0, amount)))
    out = []
    inserted = False
    for tag, val in fields:
        if not inserted and tag > "54":
            out.append(("54", amount_s))
            inserted = True
        out.append((tag, val))
    if not inserted:
        out.append(("54", amount_s))
    body = "".join(_tlv(t, v) for t, v in out) + "6304"
    crc = crc16_ccitt(body.encode("utf-8"))
    return body + f"{crc:04X}"


def qr_matrix(payload: str):
    try:
        import qrcode
        from qrcode.constants import ERROR_CORRECT_M
        q = qrcode.QRCode(version=None, error_correction=ERROR_CORRECT_M, box_size=1, border=2)
        q.add_data(payload)
        q.make(fit=True)
        return ["".join("1" if cell else "0" for cell in row) for row in q.get_matrix()]
    except Exception:
        return []


class Store:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.lock = threading.RLock()
        self.config_file = self.root / "store_config.json"
        self.products_file = self.root / "store_products.json"
        self.vouchers_file = self.root / "store_vouchers.json"
        self.orders_file = self.root / "store_orders.json"
        self.entitlements_file = self.root / "entitlements.json"
        self.gamedata_file = self.root / "gamedata.json"
        self.ensure_defaults()

    # ---- JSON helpers -------------------------------------------------
    def _read(self, path: Path, default):
        try:
            if path.exists():
                data = json.loads(path.read_text(encoding="utf-8") or "null")
                if data is not None:
                    return data
        except Exception:
            pass
        return json.loads(json.dumps(default))

    def _write(self, path: Path, data):
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)

    def ensure_defaults(self):
        with self.lock:
            if not self.config_file.exists():
                self._write(self.config_file, DEFAULT_CONFIG)
            if not self.products_file.exists():
                self._write(self.products_file, DEFAULT_PRODUCTS)
            if not self.vouchers_file.exists():
                self._write(self.vouchers_file, DEFAULT_VOUCHERS)
            if not self.orders_file.exists():
                self._write(self.orders_file, {})
            if not self.entitlements_file.exists():
                self._write(self.entitlements_file, {})
            if not self.gamedata_file.exists():
                self._write(self.gamedata_file, DEFAULT_GAMEDATA)
            (self.root / "gamedata").mkdir(exist_ok=True)

    # ---- Config -------------------------------------------------------
    def config(self):
        cfg = json.loads(json.dumps(DEFAULT_CONFIG))
        raw = self._read(self.config_file, {})
        if isinstance(raw, dict):
            for k, v in raw.items():
                if k == "qris" and isinstance(v, dict):
                    cfg["qris"].update(v)
                else:
                    cfg[k] = v
        cfg["adminToken"] = os.environ.get("NUSABAY_ADMIN_TOKEN") or cfg.get("adminToken") or DEFAULT_ADMIN_TOKEN
        q = cfg["qris"]
        for env_key, field in (
            ("QRIS_ENABLED", "enabled"),
            ("QRIS_MODE", "mode"),
            ("QRIS_MERCHANT", "merchant_qris"),
            ("QRIS_GATEWAY_URL", "gateway_url"),
            ("QRIS_GATEWAY_API_KEY", "gateway_api_key"),
            ("QRIS_WEBHOOK_SECRET", "webhook_secret"),
            ("QRIS_CALLBACK_URL", "callback_url"),
        ):
            if os.environ.get(env_key):
                if field == "enabled":
                    q[field] = os.environ[env_key].strip().lower() in ("1", "true", "yes", "on")
                else:
                    q[field] = os.environ[env_key]
        return cfg

    def public_config(self):
        cfg = self.config()
        q = cfg.get("qris") or {}
        return {
            "storeName": cfg.get("storeName") or "NusaBay Store",
            "currency": cfg.get("currency") or "IDR",
            "qrisEnabled": bool(q.get("enabled") and (q.get("gateway_url") or q.get("merchant_qris") or q.get("fallbackPayload"))),
            "qrisMode": q.get("mode") or "manual",
        }

    def update_config(self, patch):
        if not isinstance(patch, dict):
            return self.config()
        with self.lock:
            raw = self._read(self.config_file, DEFAULT_CONFIG)
            if not isinstance(raw, dict):
                raw = json.loads(json.dumps(DEFAULT_CONFIG))
            for k, v in patch.items():
                if k == "qris" and isinstance(v, dict):
                    raw.setdefault("qris", {})
                    raw["qris"].update(v)
                elif k in ("adminToken", "storeName", "currency", "orderTtlSeconds"):
                    raw[k] = v
            self._write(self.config_file, raw)
        return self.config()

    def check_admin(self, token):
        cfg = self.config()
        return bool(token) and secrets.compare_digest(str(token), str(cfg.get("adminToken") or ""))

    # ---- Products -----------------------------------------------------
    def products(self, include_inactive=False):
        with self.lock:
            raw = self._read(self.products_file, DEFAULT_PRODUCTS)
        if isinstance(raw, dict):
            raw = raw.get("products") or []
        out = []
        for p in raw if isinstance(raw, list) else []:
            if not isinstance(p, dict) or not p.get("id"):
                continue
            if not include_inactive and p.get("active") is False:
                continue
            p = dict(p)
            p["price"] = int(p.get("price") or 0)
            if p.get("compareAtPrice") is not None:
                p["compareAtPrice"] = int(p.get("compareAtPrice") or 0)
            if p.get("durationDays") is not None:
                p["durationDays"] = int(p.get("durationDays") or 0)
            p.setdefault("active", True)
            p.setdefault("currency", "IDR")
            p.setdefault("kind", "vip")
            p.setdefault("features", [])
            p.setdefault("sort", 100)
            out.append(p)
        out.sort(key=lambda x: (x.get("sort", 100), x.get("price", 0), str(x.get("id"))))
        return out

    def find_product(self, product_id):
        for p in self.products(include_inactive=True):
            if str(p.get("id")) == str(product_id):
                return p
        return None

    def upsert_product(self, product):
        if not isinstance(product, dict):
            raise ValueError("product harus object")
        pid = str(product.get("id") or "").strip().lower().replace(" ", "-")
        if not pid:
            base = str(product.get("name") or "product").strip().lower()
            pid = "".join(ch if ch.isalnum() else "-" for ch in base).strip("-")[:40] or ("p-" + secrets.token_hex(3))
        product = dict(product)
        product["id"] = pid
        if "price" in product:
            product["price"] = int(product.get("price") or 0)
        with self.lock:
            items = self._read(self.products_file, DEFAULT_PRODUCTS)
            if isinstance(items, dict):
                items = items.get("products") or []
            if not isinstance(items, list):
                items = []
            replaced = False
            for i, p in enumerate(items):
                if isinstance(p, dict) and str(p.get("id")) == pid:
                    merged = dict(p)
                    merged.update(product)
                    items[i] = merged
                    replaced = True
                    break
            if not replaced:
                items.append(product)
            self._write(self.products_file, items)
        return self.find_product(pid)

    def delete_product(self, product_id):
        with self.lock:
            items = self._read(self.products_file, DEFAULT_PRODUCTS)
            if not isinstance(items, list):
                items = []
            new_items = [p for p in items if not (isinstance(p, dict) and str(p.get("id")) == str(product_id))]
            self._write(self.products_file, new_items)
            return len(new_items) != len(items)

    # ---- Vouchers -----------------------------------------------------
    def vouchers(self):
        with self.lock:
            raw = self._read(self.vouchers_file, {})
        if isinstance(raw, list):
            out = {}
            for v in raw:
                if isinstance(v, dict) and v.get("code"):
                    out[str(v["code"]).upper()] = v
            return out
        return {str(k).upper(): dict(v) for k, v in raw.items()} if isinstance(raw, dict) else {}

    def upsert_voucher(self, voucher):
        if not isinstance(voucher, dict):
            raise ValueError("voucher harus object")
        code = str(voucher.get("code") or "").strip().upper()
        if not code:
            code = "NB" + secrets.token_hex(3).upper()
        voucher = dict(voucher)
        voucher["code"] = code
        for k in ("value", "minPurchase", "maxDiscount", "usageLimit", "perUserLimit"):
            if k in voucher and voucher[k] not in (None, ""):
                try:
                    voucher[k] = int(voucher[k])
                except Exception:
                    voucher[k] = 0
            elif k in ("minPurchase", "maxDiscount"):
                voucher[k] = 0
            elif k in ("usageLimit", "perUserLimit"):
                voucher[k] = 0
        if "expiresAt" in voucher:
            voucher["expiresAt"] = parse_ts(voucher.get("expiresAt"))
        voucher.setdefault("type", "percent")
        voucher.setdefault("active", True)
        voucher.setdefault("usedCount", 0)
        voucher.setdefault("usedBy", {})
        with self.lock:
            vs = self.vouchers()
            if code in vs:
                merged = dict(vs[code])
                merged.update(voucher)
                vs[code] = merged
            else:
                vs[code] = voucher
            self._write(self.vouchers_file, vs)
        return vs[code]

    def delete_voucher(self, code):
        code = str(code or "").strip().upper()
        with self.lock:
            vs = self.vouchers()
            existed = code in vs
            vs.pop(code, None)
            self._write(self.vouchers_file, vs)
            return existed

    def _voucher_discount(self, voucher, product, price, discord=""):
        if not voucher:
            return 0, "Voucher tidak ditemukan"
        if voucher.get("active") is False:
            return 0, "Voucher tidak aktif"
        expires = parse_ts(voucher.get("expiresAt"))
        if expires and expires < int(time.time()):
            return 0, "Voucher sudah kedaluwarsa"
        applies = voucher.get("appliesTo") or voucher.get("products") or []
        if isinstance(applies, str):
            applies = [x.strip() for x in applies.split(",") if x.strip()]
        if applies and str(product.get("id")) not in [str(x) for x in applies]:
            return 0, "Voucher tidak berlaku untuk produk ini"
        min_purchase = int(voucher.get("minPurchase") or 0)
        if min_purchase and price < min_purchase:
            return 0, f"Minimal pembelian Rp{min_purchase:,}".replace(",", ".")
        limit = int(voucher.get("usageLimit") or 0)
        used = int(voucher.get("usedCount") or 0)
        if limit and used >= limit:
            return 0, "Kuota voucher sudah habis"
        per_user = int(voucher.get("perUserLimit") or 0)
        if per_user and discord:
            used_by = voucher.get("usedBy") or {}
            if int(used_by.get(str(discord)) or 0) >= per_user:
                return 0, "Voucher sudah kamu pakai"
        vtype = str(voucher.get("type") or "percent").lower()
        value = int(voucher.get("value") or 0)
        if value <= 0:
            return 0, "Nilai voucher tidak valid"
        if vtype in ("percent", "percentage", "persen"):
            discount = int(round(price * value / 100.0))
            max_disc = int(voucher.get("maxDiscount") or 0)
            if max_disc > 0:
                discount = min(discount, max_disc)
        else:
            discount = value
        discount = max(0, min(price, int(discount)))
        return discount, "Voucher terpasang"

    def check_voucher(self, code, product_id, discord=""):
        code = str(code or "").strip().upper()
        product = self.find_product(product_id)
        if not product:
            return {"ok": False, "valid": False, "message": "Produk tidak ditemukan"}
        if not code:
            return {"ok": False, "valid": False, "message": "Kode voucher kosong"}
        voucher = self.vouchers().get(code)
        price = int(product.get("price") or 0)
        if not voucher:
            return {"ok": True, "valid": False, "message": "Voucher tidak ditemukan", "code": code, "price": price, "discount": 0, "finalPrice": price}
        discount, msg = self._voucher_discount(voucher, product, price, discord)
        if msg != "Voucher terpasang":
            return {"ok": True, "valid": False, "message": msg, "code": code, "price": price, "discount": 0, "finalPrice": price}
        return {
            "ok": True,
            "valid": True,
            "message": msg,
            "code": code,
            "name": voucher.get("name") or voucher.get("description") or code,
            "type": voucher.get("type") or "percent",
            "value": int(voucher.get("value") or 0),
            "expiresAt": parse_ts(voucher.get("expiresAt")),
            "price": price,
            "discount": discount,
            "finalPrice": max(0, price - discount),
        }

    # ---- Entitlements / VIP ------------------------------------------
    def entitlements(self):
        with self.lock:
            data = self._read(self.entitlements_file, {})
        return data if isinstance(data, dict) else {}

    def get_vip(self, discord):
        now = int(time.time())
        if not discord:
            return {"active": False, "until": 0, "tier": "warga", "daysLeft": 0, "plan": ""}
        ent = self.entitlements().get(str(discord)) or {}
        until = int(ent.get("vipUntil") or 0)
        active = until > now
        days_left = max(0, int((until - now + 86399) // 86400)) if active else 0
        return {
            "active": active,
            "until": until if active else 0,
            "tier": "VIP" if active else "warga",
            "plan": ent.get("vipPlan") or ("VIP" if active else ""),
            "daysLeft": days_left,
            "purchases": len(ent.get("purchases") or []),
        }

    def _grant_entitlement(self, discord, product, order_id):
        discord = str(discord)
        now = int(time.time())
        with self.lock:
            ents = self.entitlements()
            ent = ents.get(discord) if isinstance(ents.get(discord), dict) else {}
            days = int(product.get("durationDays") or 0)
            if str(product.get("kind") or "") == "vip" or days > 0:
                if days <= 0:
                    days = 30
                base = max(now, int(ent.get("vipUntil") or 0))
                ent["vipUntil"] = base + days * 86400
                ent["vipPlan"] = product.get("name") or "VIP"
                ent["lastOrderId"] = order_id
                ent.setdefault("purchases", []).append({
                    "orderId": order_id,
                    "productId": product.get("id"),
                    "name": product.get("name"),
                    "days": days,
                    "at": now,
                })
                ent["purchases"] = ent["purchases"][-50:]
            ents[discord] = ent
            self._write(self.entitlements_file, ents)
        return self.get_vip(discord)

    # ---- Orders -------------------------------------------------------
    def _load_orders(self):
        with self.lock:
            data = self._read(self.orders_file, {})
        return data if isinstance(data, dict) else {}

    def _save_orders(self, data):
        with self.lock:
            self._write(self.orders_file, data)

    def _expire_orders(self):
        now = int(time.time())
        orders = self._load_orders()
        changed = False
        for o in orders.values():
            if isinstance(o, dict) and o.get("status") == "pending" and int(o.get("expiresAt") or 0) and int(o.get("expiresAt")) < now:
                o["status"] = "expired"
                changed = True
        if changed:
            self._save_orders(orders)
        return orders

    def get_order(self, order_id):
        orders = self._expire_orders()
        o = orders.get(str(order_id))
        return dict(o) if isinstance(o, dict) else None

    def list_orders(self, discord=None, limit=50):
        orders = self._expire_orders()
        vals = [o for o in orders.values() if isinstance(o, dict)]
        if discord:
            vals = [o for o in vals if str(o.get("discord")) == str(discord)]
        vals.sort(key=lambda x: x.get("createdAt", 0), reverse=True)
        return [dict(v) for v in vals[:limit]]

    def _qris_payment(self, order, product, profile):
        cfg = self.config()
        q = cfg.get("qris") or {}
        amount = int(order.get("amount") or 0)
        ttl = int(cfg.get("orderTtlSeconds") or 900)
        expires_at = int(order.get("expiresAt") or (int(time.time()) + ttl))
        payment = {
            "method": "qris",
            "status": "pending",
            "amount": amount,
            "currency": order.get("currency") or "IDR",
            "expiresAt": expires_at,
            "qrPayload": "",
            "qrMatrix": [],
            "qrImageUrl": "",
            "mode": "manual",
            "instructions": q.get("instructions") or "Scan QRIS lalu selesaikan pembayaran.",
            "gateway": None,
        }
        payload = ""
        image_url = ""
        gateway_url = str(q.get("gateway_url") or "").strip()
        merchant_qris = str(q.get("merchant_qris") or "").strip()
        fallback = str(q.get("fallbackPayload") or "").strip()
        if gateway_url:
            payment["mode"] = "gateway"
            body = {
                "order_id": order["id"],
                "orderId": order["id"],
                "amount": amount,
                "currency": order.get("currency") or "IDR",
                "product_id": product.get("id"),
                "product_name": product.get("name"),
                "customer": {"discord": order.get("discord"), "name": (profile or {}).get("displayName") or (profile or {}).get("name") or ""},
                "callback_url": q.get("callback_url") or "",
            }
            try:
                req = urllib.request.Request(
                    gateway_url,
                    data=json.dumps(body).encode("utf-8"),
                    headers={
                        "Content-Type": "application/json",
                        "Accept": "application/json",
                        **({"Authorization": "Bearer " + str(q.get("gateway_api_key"))} if q.get("gateway_api_key") else {}),
                    },
                    method=str(q.get("gateway_method") or "POST").upper(),
                )
                with urllib.request.urlopen(req, timeout=15) as r:
                    raw = r.read().decode("utf-8", "replace")
                try:
                    resp = json.loads(raw or "{}")
                except Exception:
                    resp = {"raw": raw[:2000]}
                payment["gateway"] = {k: resp.get(k) for k in ("id", "reference", "status", "qr_url", "qr_image_url", "checkout_url") if k in resp}
                def pick(*keys):
                    for k in keys:
                        v = resp.get(k)
                        if isinstance(v, (str, int, float)) and str(v).strip():
                            return str(v)
                    data = resp.get("data") if isinstance(resp.get("data"), dict) else {}
                    for k in keys:
                        v = data.get(k)
                        if isinstance(v, (str, int, float)) and str(v).strip():
                            return str(v)
                    return ""
                payload = pick("qr_payload", "qrPayload", "qr_string", "qrString", "qris_payload", "qrisPayload", "qr_content", "qrContent", "payload")
                image_url = pick("qr_image_url", "qrImageUrl", "qr_url", "qrUrl", "qr_image", "qrImage", "image_url", "imageUrl")
                checkout = pick("checkout_url", "checkoutUrl", "payment_url", "paymentUrl", "invoice_url", "invoiceUrl")
                if checkout and not image_url:
                    payment["checkoutUrl"] = checkout
                gstatus = pick("status", "payment_status", "transaction_status").lower()
                if gstatus in PAID_STATES:
                    payment["status"] = "paid"
            except Exception as e:
                payment["gateway"] = {"error": str(e)}
        elif merchant_qris:
            payment["mode"] = "static_qris"
            payload = dynamic_qris(merchant_qris, amount)
        elif fallback:
            payment["mode"] = "manual"
            payload = fallback.replace("{order_id}", order["id"]).replace("{amount}", str(amount))
        else:
            payment["mode"] = "manual"
            payment["instructions"] = "QRIS belum dikonfigurasi. Hubungi admin untuk konfirmasi pembayaran manual."
        if payload:
            payment["qrPayload"] = payload
            payment["qrMatrix"] = qr_matrix(payload)
        if image_url:
            payment["qrImageUrl"] = image_url
        if not payment["qrImageUrl"] and q.get("qr_image_url_template") and payment["qrPayload"]:
            tmpl = str(q.get("qr_image_url_template"))
            payment["qrImageUrl"] = tmpl.replace("{payload}", urllib.parse.quote(payment["qrPayload"]))
        return payment

    def create_order(self, profile, product_id, voucher_code=""):
        product = self.find_product(product_id)
        if not product or product.get("active") is False:
            raise ValueError("Produk tidak ditemukan atau tidak aktif")
        discord = str((profile or {}).get("discord") or "")
        if not discord:
            raise ValueError("Login diperlukan untuk membuat order")
        stock = product.get("stock")
        if stock is not None and int(stock) <= 0:
            raise ValueError("Stok produk habis")
        price = int(product.get("price") or 0)
        discount = 0
        voucher_code = str(voucher_code or "").strip().upper()
        if voucher_code:
            vs = self.vouchers()
            v = vs.get(voucher_code)
            if not v:
                raise ValueError("Voucher tidak ditemukan")
            discount, msg = self._voucher_discount(v, product, price, discord)
            if msg != "Voucher terpasang":
                raise ValueError(msg)
        amount = max(0, price - discount)
        ttl = int(self.config().get("orderTtlSeconds") or 900)
        now = int(time.time())
        order_id = "ord_" + secrets.token_hex(8)
        order = {
            "id": order_id,
            "productId": product.get("id"),
            "productName": product.get("name") or product.get("id"),
            "productKind": product.get("kind") or "vip",
            "durationDays": int(product.get("durationDays") or 0),
            "discord": discord,
            "buyerName": (profile or {}).get("displayName") or (profile or {}).get("name") or "",
            "currency": product.get("currency") or self.config().get("currency") or "IDR",
            "originalAmount": price,
            "discount": discount,
            "amount": amount,
            "voucher": voucher_code or None,
            "status": "pending",
            "createdAt": now,
            "expiresAt": now + ttl,
            "paidAt": 0,
            "granted": False,
            "payment": None,
        }
        order["payment"] = self._qris_payment(order, product, profile)
        with self.lock:
            orders = self._load_orders()
            orders[order_id] = order
            self._save_orders(orders)
        return dict(order)

    def mark_paid(self, order_id, source="manual", note=""):
        orders = self._load_orders()
        order = orders.get(str(order_id))
        if not isinstance(order, dict):
            raise ValueError("Order tidak ditemukan")
        if order.get("status") == "paid" and order.get("granted"):
            return dict(order)
        product = self.find_product(order.get("productId")) or {
            "id": order.get("productId"),
            "name": order.get("productName"),
            "kind": order.get("productKind") or "vip",
            "durationDays": order.get("durationDays") or 30,
        }
        now = int(time.time())
        order["status"] = "paid"
        order["paidAt"] = now
        order["paidSource"] = source
        order["paidNote"] = note
        if not order.get("granted"):
            order["granted"] = True
            order["vip"] = self._grant_entitlement(order.get("discord"), product, order_id)
            voucher_code = order.get("voucher")
            if voucher_code:
                with self.lock:
                    vs = self.vouchers()
                    v = vs.get(str(voucher_code).upper())
                    if isinstance(v, dict):
                        v["usedCount"] = int(v.get("usedCount") or 0) + 1
                        used_by = v.get("usedBy") if isinstance(v.get("usedBy"), dict) else {}
                        used_by[str(order.get("discord"))] = int(used_by.get(str(order.get("discord"))) or 0) + 1
                        v["usedBy"] = used_by
                        vs[str(voucher_code).upper()] = v
                        self._write(self.vouchers_file, vs)
            if product.get("stock") is not None:
                with self.lock:
                    items = self._read(self.products_file, DEFAULT_PRODUCTS)
                    for p in items if isinstance(items, list) else []:
                        if isinstance(p, dict) and str(p.get("id")) == str(product.get("id")):
                            try:
                                p["stock"] = max(0, int(p.get("stock") or 0) - 1)
                            except Exception:
                                pass
                    self._write(self.products_file, items)
        if isinstance(order.get("payment"), dict):
            order["payment"]["status"] = "paid"
        orders[str(order_id)] = order
        self._save_orders(orders)
        return dict(order)

    def qris_callback(self, body, headers=None):
        headers = headers or {}
        cfg = self.config()
        secret = str((cfg.get("qris") or {}).get("webhook_secret") or "")
        if secret:
            supplied = (
                headers.get("X-Webhook-Secret")
                or headers.get("X-Callback-Token")
                or headers.get("X-Qris-Secret")
                or (body.get("secret") if isinstance(body, dict) else "")
                or ""
            )
            if not secrets.compare_digest(str(supplied), secret):
                return {"ok": False, "error": "invalid_secret"}
        def pick(*keys):
            for k in keys:
                v = body.get(k)
                if v not in (None, ""):
                    return v
            data = body.get("data") if isinstance(body.get("data"), dict) else {}
            for k in keys:
                v = data.get(k)
                if v not in (None, ""):
                    return v
            return None
        order_id = pick("order_id", "orderId", "external_id", "externalId", "merchant_ref", "merchantRef", "reference_id", "referenceId")
        status = str(pick("status", "payment_status", "paymentStatus", "transaction_status", "transactionStatus") or "").lower()
        if not order_id:
            return {"ok": False, "error": "missing_order_id"}
        order = self.get_order(str(order_id))
        if not order:
            return {"ok": False, "error": "order_not_found"}
        if status in PAID_STATES:
            order = self.mark_paid(str(order_id), source="qris_callback", note=json.dumps(body, ensure_ascii=False)[:500])
            return {"ok": True, "status": "paid", "order": order}
        if status in ("expired", "expire", "failed", "fail", "cancel", "cancelled", "canceled"):
            orders = self._load_orders()
            if str(order_id) in orders and orders[str(order_id)].get("status") == "pending":
                orders[str(order_id)]["status"] = "expired"
                orders[str(order_id)]["payment"] = dict(orders[str(order_id)].get("payment") or {}, status="expired")
                self._save_orders(orders)
            return {"ok": True, "status": "expired", "order": self.get_order(str(order_id))}
        return {"ok": True, "status": order.get("status"), "order": order}

    # ---- Game data manifest ------------------------------------------
    def gamedata_config(self):
        cfg = self._read(self.gamedata_file, DEFAULT_GAMEDATA)
        if not isinstance(cfg, dict):
            cfg = json.loads(json.dumps(DEFAULT_GAMEDATA))
        out = json.loads(json.dumps(DEFAULT_GAMEDATA))
        out.update(cfg)
        return out

    def update_gamedata(self, patch):
        if not isinstance(patch, dict):
            return self.gamedata_config()
        with self.lock:
            cfg = self.gamedata_config()
            cfg.update(patch)
            if not cfg.get("updatedAt"):
                cfg["updatedAt"] = int(time.time())
            self._write(self.gamedata_file, cfg)
        return self.gamedata_config()

    def gamedata_manifest(self, profile=None):
        cfg = self.gamedata_config()
        files = []
        for f in cfg.get("files") or []:
            if not isinstance(f, dict):
                continue
            path = str(f.get("path") or f.get("name") or "").strip().lstrip("/")
            if not path:
                continue
            url = str(f.get("url") or "")
            if not url and cfg.get("baseUrl"):
                url = str(cfg["baseUrl"]).rstrip("/") + "/" + urllib.parse.quote(path)
            size = int(f.get("bytes") or f.get("size") or 0)
            item = {"path": path, "url": url, "bytes": size}
            if f.get("sha256"):
                item["sha256"] = f.get("sha256")
            files.append(item)
        total = int(cfg.get("totalBytes") or 0) or sum(f["bytes"] for f in files) or int(cfg.get("estimatedBytes") or 0)
        required_vip = bool(cfg.get("requiredVip", True))
        discord = str((profile or {}).get("discord") or "")
        vip = self.get_vip(discord) if discord else {"active": False, "until": 0, "tier": "warga", "daysLeft": 0}
        locked = required_vip and not vip.get("active")
        return {
            "ok": True,
            "version": cfg.get("version") or 1,
            "label": cfg.get("label") or "GTA V Game Data",
            "description": cfg.get("description") or "",
            "estimatedBytes": int(cfg.get("estimatedBytes") or 0),
            "totalBytes": total,
            "fileCount": len(files),
            "requiredVip": required_vip,
            "vip": vip,
            "locked": locked,
            "reason": "vip_required" if locked else "",
            "dest": cfg.get("dest") or "GTAV",
            "updatedAt": cfg.get("updatedAt") or 0,
            "available": bool(files) and all(f.get("url") for f in files),
            "files": [] if locked else files,
        }

"""
Grand Royale Cloud SaaS — Self-Coded Python 3.13 + Pandas + NumPy Backend Intelligence Engine
Zero 3rd-party AI model URLs. Uses SQLite + Pandas DataFrames + NumPy vectorized math.
"""

import json
import math
import os
import sqlite3
import sys
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import numpy as np
    import pandas as pd
    HAS_DATA_STACK = True
except ImportError:
    np = None
    pd = None
    HAS_DATA_STACK = False

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DB_PATH = os.path.join(ROOT_DIR, "data", "grand_royale_pms.sqlite")


def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def compute_yield_model():
    """Self-coded NumPy + Pandas dynamic tariff & yield optimization model."""
    conn = get_conn()
    try:
        rows = conn.execute("SELECT type, status, tariff FROM rooms").fetchall()
        if not rows:
            return {
                "engine": "GrandRoyale-Python-Pandas-NumPy-YieldEngine-v2.0",
                "dataStack": {"numpy": getattr(np, "__version__", None), "pandas": getattr(pd, "__version__", None)},
                "modelType": "Self-Coded NumPy Logistic Elasticity Curve",
                "generatedAt": datetime.now().isoformat(),
                "recommendations": [],
            }

        recommendations = []
        if HAS_DATA_STACK:
            df = pd.DataFrame([dict(r) for r in rows])
            df["is_occ"] = (df["status"] == "occupied").astype(int)
            df["is_avail"] = (df["status"] == "available").astype(int)
            grouped = df.groupby("type", as_index=False).agg(
                totalKeys=("status", "count"),
                occupiedKeys=("is_occ", "sum"),
                availableKeys=("is_avail", "sum"),
                baseTariff=("tariff", "mean"),
            )
            occ_ratios = grouped["occupiedKeys"].to_numpy(dtype=float) / np.maximum(1, grouped["totalKeys"].to_numpy(dtype=float))
            pressures = 1.0 / (1.0 + np.exp(-6.0 * (occ_ratios - 0.65)))
            multipliers = np.round(0.92 + (pressures * 0.28), 3)
            rec_tariffs = (np.round((grouped["baseTariff"].to_numpy(dtype=float) * multipliers) / 50.0) * 50).astype(int)

            for i, row in grouped.iterrows():
                mult = float(multipliers[i])
                signal = "SURGE_INCREASE" if mult > 1.04 else ("PROMO_DISCOUNT" if mult < 0.97 else "HOLD_OPTIMAL")
                recommendations.append({
                    "category": str(row["type"]),
                    "totalKeys": int(row["totalKeys"]),
                    "occupiedKeys": int(row["occupiedKeys"]),
                    "availableKeys": int(row["availableKeys"]),
                    "occupancyPct": round(float(occ_ratios[i]) * 100, 1),
                    "baseTariff": int(round(float(row["baseTariff"]))),
                    "recommendedTariff": int(rec_tariffs[i]),
                    "multiplier": mult,
                    "signal": signal,
                })
        else:
            by_cat = {}
            for r in rows:
                cat = r["type"]
                by_cat.setdefault(cat, {"total": 0, "occupied": 0, "available": 0, "tariffs": []})
                by_cat[cat]["total"] += 1
                by_cat[cat]["tariffs"].append(float(r["tariff"]))
                if r["status"] == "occupied":
                    by_cat[cat]["occupied"] += 1
                elif r["status"] == "available":
                    by_cat[cat]["available"] += 1
            for cat, stats in by_cat.items():
                occ_ratio = stats["occupied"] / max(1, stats["total"])
                base_tariff = round(sum(stats["tariffs"]) / len(stats["tariffs"]))
                pressure = 1.0 / (1.0 + math.exp(-6.0 * (occ_ratio - 0.65)))
                mult = round(0.92 + (pressure * 0.28), 3)
                rec = int(round((base_tariff * mult) / 50.0) * 50)
                signal = "SURGE_INCREASE" if mult > 1.04 else ("PROMO_DISCOUNT" if mult < 0.97 else "HOLD_OPTIMAL")
                recommendations.append({
                    "category": cat,
                    "totalKeys": stats["total"],
                    "occupiedKeys": stats["occupied"],
                    "availableKeys": stats["available"],
                    "occupancyPct": round(occ_ratio * 100, 1),
                    "baseTariff": base_tariff,
                    "recommendedTariff": rec,
                    "multiplier": mult,
                    "signal": signal,
                })

        return {
            "engine": "GrandRoyale-Python-Pandas-NumPy-YieldEngine-v2.0",
            "dataStack": {"numpy": getattr(np, "__version__", None), "pandas": getattr(pd, "__version__", None)},
            "modelType": "Self-Coded Pandas + NumPy Logistic Elasticity Curve",
            "generatedAt": datetime.now().isoformat(),
            "recommendations": recommendations,
        }
    finally:
        conn.close()


def forecast_7_days():
    """Self-coded 7-day occupancy & revenue forecaster from SQLite pipeline."""
    conn = get_conn()
    try:
        settings = conn.execute("SELECT business_date FROM hotels ORDER BY created_at LIMIT 1").fetchone()
        biz_date_str = settings["business_date"] if settings else datetime.now().strftime("%Y-%m-%d")
        biz_date = datetime.strptime(biz_date_str, "%Y-%m-%d")

        total_rooms = conn.execute("SELECT COUNT(*) as c FROM rooms WHERE status != 'maintenance'").fetchone()["c"]
        avg_tariff = conn.execute("SELECT AVG(tariff) as a FROM rooms").fetchone()["a"] or 0
        reservations = conn.execute(
            "SELECT checkin_date, checkout_date, nightly_rate FROM reservations WHERE status IN ('Confirmed', 'Checked In')"
        ).fetchall()

        days = []
        for offset in range(7):
            d = biz_date + timedelta(days=offset)
            d_str = d.strftime("%Y-%m-%d")
            booked = 0
            confirmed_rev = 0.0
            for res in reservations:
                if res["checkin_date"] <= d_str < res["checkout_date"]:
                    booked += 1
                    confirmed_rev += float(res["nightly_rate"])

            projected_occ = round((booked / max(1, total_rooms)) * 100, 1) if total_rooms > 0 else 0.0
            days.append({
                "date": d_str,
                "dayName": d.strftime("%a"),
                "confirmedOccupied": booked,
                "confirmedRevenue": round(confirmed_rev),
                "projectedOccupancyPct": projected_occ,
                "projectedRevenue": round(confirmed_rev if confirmed_rev > 0 else 0),
                "avgSellableTariff": round(avg_tariff),
            })

        return {
            "engine": "GrandRoyale-Python-Pandas-NumPy-Forecaster-v2.0",
            "sellableKeys": total_rooms,
            "forecast": days,
        }
    finally:
        conn.close()


def audit_anomalies():
    """Self-coded operational & financial anomaly detector."""
    conn = get_conn()
    try:
        alerts = []
        low_stock = conn.execute("SELECT sku, name, current_stock, reorder_level, unit FROM inventory_items WHERE current_stock <= reorder_level").fetchall()
        for item in low_stock:
            alerts.append({
                "severity": "HIGH",
                "domain": "Inventory",
                "message": f"{item['name']} ({item['sku']}) at {item['current_stock']} {item['unit']} (reorder <= {item['reorder_level']})",
            })

        high_balance_folios = conn.execute(
            """
            SELECT f.folio_no, f.guest_name, f.room_number,
                   COALESCE((SELECT SUM(amount + gst_amount) FROM folio_items WHERE folio_id = f.id), 0) - r.advance_paid as due
            FROM folios f JOIN reservations r ON r.id = f.reservation_id
            WHERE f.status = 'Open'
            """
        ).fetchall()
        for f in high_balance_folios:
            if f["due"] >= 15000:
                alerts.append({
                    "severity": "MEDIUM",
                    "domain": "Finance",
                    "message": f"Open Folio {f['folio_no']} (Rm {f['room_number']} - {f['guest_name']}) has ₹{round(f['due']):,} pending due",
                })

        ooo_rooms = conn.execute("SELECT number, notes FROM rooms WHERE status = 'maintenance'").fetchall()
        for r in ooo_rooms:
            alerts.append({
                "severity": "INFO",
                "domain": "Maintenance",
                "message": f"Room {r['number']} blocked Out-of-Order: {r['notes'] or 'Engineering inspection'}",
            })

        return {
            "engine": "GrandRoyale-Python-Auditor-v2.0",
            "alertCount": len(alerts),
            "alerts": alerts,
        }
    finally:
        conn.close()


class EngineHandler(BaseHTTPRequestHandler):
    def _send_json(self, payload, code=200):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        return

    def do_GET(self):
        if self.path == "/health":
            self._send_json({
                "ok": True,
                "engine": "Python 3.13 + Pandas + NumPy PMS Engine",
                "numpy": getattr(np, "__version__", None),
                "pandas": getattr(pd, "__version__", None),
            })
        elif self.path == "/yield":
            self._send_json(compute_yield_model())
        elif self.path == "/forecast":
            self._send_json(forecast_7_days())
        elif self.path == "/audit":
            self._send_json(audit_anomalies())
        elif self.path == "/all":
            self._send_json({
                "health": {
                    "ok": True,
                    "python": sys.version.split()[0],
                    "numpy": getattr(np, "__version__", None),
                    "pandas": getattr(pd, "__version__", None),
                },
                "yield": compute_yield_model(),
                "forecast": forecast_7_days(),
                "audit": audit_anomalies(),
            })
        else:
            self._send_json({"error": "Unknown Python engine endpoint"}, 404)


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--cli":
        cmd = sys.argv[2] if len(sys.argv) > 2 else "all"
        if cmd == "yield":
            print(json.dumps(compute_yield_model()))
        elif cmd == "forecast":
            print(json.dumps(forecast_7_days()))
        elif cmd == "audit":
            print(json.dumps(audit_anomalies()))
        else:
            print(json.dumps({
                "health": {
                    "ok": True,
                    "python": sys.version.split()[0],
                    "numpy": getattr(np, "__version__", None),
                    "pandas": getattr(pd, "__version__", None),
                },
                "yield": compute_yield_model(),
                "forecast": forecast_7_days(),
                "audit": audit_anomalies(),
            }))
    else:
        port = int(os.environ.get("PY_ENGINE_PORT", "5001"))
        server = ThreadingHTTPServer(("127.0.0.1", port), EngineHandler)
        print(f"Python PMS Engine listening on http://127.0.0.1:{port}", flush=True)
        server.serve_forever()

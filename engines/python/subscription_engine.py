#!/usr/bin/env python3
"""
Self-Coded Hospitality SaaS Subscription Expiry & 1-Day Grace Bonus Engine.
Deterministically evaluates subscription_expires_at against current UTC time:
  - Active: now <= expires_at
  - Grace Warning (1 day bonus): expires_at < now <= expires_at + 24h
  - Expired / Auto-Deactivate: now > expires_at + 24h
"""
import json
import sys
from datetime import datetime, timedelta, timezone


def parse_iso(val: str) -> datetime:
    clean = val.strip()
    if clean.endswith("Z"):
        clean = clean[:-1] + "+00:00"
    if " " in clean and "T" not in clean:
        clean = clean.replace(" ", "T", 1)
    dt = datetime.fromisoformat(clean)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def evaluate(expires_at_str: str, now_str: str | None = None, grace_days: int = 1) -> dict:
    now = parse_iso(now_str) if now_str else datetime.now(timezone.utc)
    if not expires_at_str:
        return {
            "status": "ACTIVE",
            "inGrace": False,
            "autoDeactivate": False,
            "graceEndsAt": None,
            "hoursRemaining": None,
            "daysRemaining": None,
        }

    exp = parse_iso(expires_at_str)
    grace_end = exp + timedelta(days=max(1, grace_days))

    if now <= exp:
        diff_sec = (exp - now).total_seconds()
        return {
            "status": "ACTIVE",
            "inGrace": False,
            "autoDeactivate": False,
            "expiresAt": exp.isoformat(),
            "graceEndsAt": grace_end.isoformat(),
            "hoursRemaining": round(diff_sec / 3600, 2),
            "daysRemaining": max(0, int(diff_sec // 86400)),
        }

    if now <= grace_end:
        grace_left_sec = (grace_end - now).total_seconds()
        return {
            "status": "GRACE_WARNING",
            "inGrace": True,
            "autoDeactivate": False,
            "expiresAt": exp.isoformat(),
            "graceEndsAt": grace_end.isoformat(),
            "hoursRemaining": round(grace_left_sec / 3600, 2),
            "daysRemaining": 0,
            "warning": "Subscription expired! 1-day bonus grace active — renew now to avoid automatic deactivation.",
        }

    return {
        "status": "EXPIRED_DEACTIVATE",
        "inGrace": False,
        "autoDeactivate": True,
        "expiresAt": exp.isoformat(),
        "graceEndsAt": grace_end.isoformat(),
        "hoursRemaining": 0,
        "daysRemaining": 0,
        "warning": "Subscription & 1-day grace period expired. Portal auto-deactivated.",
    }


def main():
    raw = sys.argv[1] if len(sys.argv) > 1 else "{}"
    data = json.loads(raw)
    result = evaluate(
        str(data.get("expiresAt") or ""),
        data.get("now"),
        int(data.get("graceDays") or 1),
    )
    print(json.dumps(result))


if __name__ == "__main__":
    main()

"""
Grand Royale SaaS — Self-Coded Python Antivirus & Bug Finder Engine
Scans workspace source files or uploaded payloads for malware signatures,
injection vulnerabilities, secret leaks, and syntax/static bugs.
Zero 3rd-party URLs or external engines.
"""

import ast
import hashlib
import json
import os
import re
import sys
from datetime import datetime

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

VIRUS_SIGNATURES = [
    ("EICAR_TEST_SIG", r"EICAR-STANDARD-ANTIVIRUS-TEST-FILE"),
    ("SUSPICIOUS_PHP_SHELL", r"<\?php\s+.*(shell_exec|passthru|system)\s*\("),
    ("INLINE_SCRIPT_XSS", r"<script[^>]*>.*?(document\.cookie|window\.location)"),
    ("POWERSHELL_ENCODED", r"powershell\s+.*-enc(odedcommand)?\s+[A-Za-z0-9+/=]{20,}"),
]

BUG_AND_VULN_PATTERNS = [
    ("UNSAFE_EVAL", "HIGH", r"\beval\s*\("),
    ("DYNAMIC_FUNCTION", "MEDIUM", r"\bnew\s+Function\s*\("),
    ("POTENTIAL_SQLI", "HIGH", r"(prepare|execute)\s*\(\s*f[\"']|\.prepare\s*\(\s*`[^`]*\$\{"),
    ("REACT_DANGEROUS_HTML", "MEDIUM", r"dangerouslySetInnerHTML"),
    ("PRIVATE_KEY_LEAK", "CRITICAL", r"-----BEGIN (RSA |EC )?PRIVATE KEY-----"),
]

SCAN_DIRS = ["src", "server", "engines"]
ALLOWED_EXTS = {".ts", ".tsx", ".js", ".py", ".java", ".cpp", ".c", ".css", ".html", ".json"}


def scan_payload_bytes(content: str, filename: str = "upload"):
    findings = []
    sha256 = hashlib.sha256(content.encode("utf-8", errors="ignore")).hexdigest()
    for name, pat in VIRUS_SIGNATURES:
        if re.search(pat, content, re.IGNORECASE | re.DOTALL):
            findings.append({"type": "ANTIVIRUS", "severity": "CRITICAL", "rule": name, "file": filename})
    for name, sev, pat in BUG_AND_VULN_PATTERNS:
        if re.search(pat, content, re.IGNORECASE):
            findings.append({"type": "BUG_SCAN", "severity": sev, "rule": name, "file": filename})
    return {
        "clean": len([f for f in findings if f["type"] == "ANTIVIRUS"]) == 0,
        "sha256": sha256,
        "findings": findings,
    }


def scan_workspace():
    files_scanned = 0
    threats = []
    bugs = []
    syntax_errors = []

    for sub in SCAN_DIRS:
        base = os.path.join(ROOT_DIR, sub)
        if not os.path.exists(base):
            continue
        for root, dirs, files in os.walk(base):
            dirs[:] = [d for d in dirs if d not in ("node_modules", "dist", "out", "__pycache__", ".git")]
            for fname in files:
                ext = os.path.splitext(fname)[1].lower()
                if ext not in ALLOWED_EXTS:
                    continue
                full = os.path.join(root, fname)
                rel = os.path.relpath(full, ROOT_DIR).replace("\\", "/")
                if rel in ("engines/python/security_scanner.py", "engines/java/com/grandroyale/hub/SecurityBugFinder.java"):
                    continue
                files_scanned += 1
                try:
                    with open(full, "r", encoding="utf-8", errors="ignore") as f:
                        content = f.read()
                except Exception:
                    continue

                for name, pat in VIRUS_SIGNATURES:
                    if re.search(pat, content, re.IGNORECASE | re.DOTALL):
                        threats.append({"rule": name, "severity": "CRITICAL", "file": rel})

                for name, sev, pat in BUG_AND_VULN_PATTERNS:
                    for m in re.finditer(pat, content):
                        line_no = content[: m.start()].count("\n") + 1
                        bugs.append({"rule": name, "severity": sev, "file": rel, "line": line_no})

                if ext == ".py":
                    try:
                        ast.parse(content, filename=rel)
                    except SyntaxError as se:
                        syntax_errors.append({"file": rel, "line": se.lineno, "error": se.msg})

    return {
        "engine": "GrandRoyale-Python-Antivirus-BugFinder-v1.0",
        "scannedAt": datetime.now().isoformat(),
        "filesScanned": files_scanned,
        "antivirusStatus": "CLEAN" if len(threats) == 0 else "THREAT_DETECTED",
        "threats": threats,
        "bugFindings": bugs[:30],
        "bugCount": len(bugs),
        "syntaxErrors": syntax_errors,
    }


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--scan-file":
        target = sys.argv[2]
        with open(target, "r", encoding="utf-8", errors="ignore") as f:
            print(json.dumps(scan_payload_bytes(f.read(), os.path.basename(target))))
    else:
        print(json.dumps(scan_workspace()))

"""Security lab (read-only, own machine only). No scanning of other hosts."""
import hashlib
import re

from skills._common import S, Result, run, safe_path, skill


def _ports(ctx) -> Result:
    out = run(["/usr/sbin/lsof", "-nP", "-iTCP", "-sTCP:LISTEN"], timeout=20).stdout.splitlines()[1:]
    seen = {}
    for line in out:
        parts = line.split()
        if len(parts) >= 9:
            seen[parts[8]] = parts[0]
    if not seen:
        return Result(True, ctx.t("Nothing is listening on TCP.", "Koi TCP port listen nahi kar raha."))
    lines = [f"{addr}  {proc}" for addr, proc in sorted(seen.items())]
    exposed = [a for a in seen if not a.startswith(("127.0.0.1", "[::1]", "localhost"))]
    note = ctx.t(f"\n{len(exposed)} listen beyond localhost.", f"\n{len(exposed)} localhost ke bahar bhi listen kar rahe hain.")
    return Result(True, "\n".join(lines[:25]) + note, private=True)


def _firewall(ctx) -> Result:
    fw = "/usr/libexec/ApplicationFirewall/socketfilterfw"
    st = run([fw, "--getglobalstate"]).stdout.strip()
    stealth = run([fw, "--getstealthmode"]).stdout.strip()
    gk = run(["/usr/sbin/spctl", "--status"]).stdout.strip()
    fv = run(["/usr/bin/fdesetup", "status"]).stdout.strip()
    return Result(True, f"{st}\n{stealth}\nGatekeeper: {gk}\n{fv}")


def _hash(ctx, path: str = "") -> Result:
    p = safe_path(path or ctx.recall("file") or "")
    if not p.is_file():
        return Result(False, ctx.t("That's not a file.", "Ye file nahi hai."))
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return Result(True, f"SHA-256 of {p.name}:\n{h.hexdigest()}")


PORTS = skill(
    "open_ports", "security", "List TCP ports listening on this Mac (read-only).", _ports,
    examples=["kaunse ports open hain", "what ports are listening"], level="L0", priority=25,
    patterns=[r"(?:what|which) ports are (?:open|listening)(?: on my mac)?", r"(?:kaunse|kaun se|konse) ports? (?:open|khule|listen kar rahe) (?:hain|hai)",
              r"(?:list |show )?(?:open|listening) ports"])
FW = skill(
    "security_status", "security", "Firewall, stealth mode, Gatekeeper and FileVault status (read-only; never changes them).", _firewall,
    examples=["firewall on hai kya", "security status batao"], level="L0", priority=12,
    patterns=[r"(?:is (?:the |my )?firewall on|firewall (?:status|on hai(?: kya)?|chal raha hai kya)|security status(?: batao)?|filevault (?:on hai|status)|gatekeeper status|is (?:filevault|gatekeeper|stealth mode) on)"])
HASH = skill(
    "file_hash", "security", "SHA-256 hash of a file (yours).", _hash,
    examples=["is file ka hash batao", "sha256 of this file"], params={"path": S}, level="L0", priority=25,
    patterns=[r"(?:sha ?256|hash)(?: of)? (?:this|it|is|ye|isko) ?(?:file)?(?: ka)?(?: hash)?(?: batao| nikalo)?",
              r"(?:is|ye|this) file (?:ka|ki) (?:hash|sha ?256|checksum)(?: batao| nikalo)?"],
    parse=lambda m, c: {})
SKILL = PORTS

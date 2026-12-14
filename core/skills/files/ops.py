"""B3 file operations inside the home folder: new folder, rename, move, copy, zip, recent files. Each has Undo."""
import shutil
import time
import zipfile
from pathlib import Path

from skills._common import HOME, S, Result, recase, safe_path, skill
from skills.files.find import mdfind

_PLACES = {"desktop": "Desktop", "documents": "Documents", "docs": "Documents", "downloads": "Downloads", "download": "Downloads",
           "home": "", "pictures": "Pictures", "music": "Music", "movies": "Movies"}


def _place(p: str) -> Path:
    k = p.lower().strip().removesuffix(" folder")
    return HOME / _PLACES[k] if k in _PLACES else safe_path(p)


def _target(ctx, path: str) -> Path:
    if "/" not in path and not path.startswith("~"):
        f = ctx.recall("file") if ctx else None
        if not f:
            raise FileNotFoundError("which file?")
        return safe_path(f)
    return safe_path(path)


def _unique(p: Path) -> Path:
    i, q = 2, p
    while q.exists():
        q = p.with_name(f"{p.stem} {i}{p.suffix}")
        i += 1
    return q


def _mkdir(ctx, name: str, where: str = "desktop") -> Result:
    d = _unique(_place(where) / recase(ctx, name).strip("/ ")[:80])
    safe_path(str(d), must_exist=False)
    d.mkdir(parents=False)
    ctx.remember("file", str(d))
    return Result(True, ctx.t(f"Created folder {d.name} in {d.parent.name}.", f"{d.parent.name} mein {d.name} folder bana diya."),
                  undo={"skill": "file_trash_undo", "args": {"path": str(d)}})


def _rename(ctx, path: str, new_name: str) -> Result:
    src = _target(ctx, path)
    new_name = recase(ctx, new_name).strip("/ ")[:120]
    if "/" in new_name or not new_name:
        return Result(False, ctx.t("That name isn't valid.", "Ye naam sahi nahi hai."))
    if not Path(new_name).suffix and src.suffix:
        new_name += src.suffix
    dst = src.with_name(new_name)
    if dst.exists():
        return Result(False, ctx.t(f"{new_name} already exists.", f"{new_name} pehle se hai."))
    src.rename(dst)
    ctx.remember("file", str(dst))
    return Result(True, ctx.t(f"Renamed to {dst.name}.", f"Naam badal ke {dst.name} kar diya."),
                  undo={"skill": "file_move", "args": {"path": str(dst), "dest": str(src)}})


def _move(ctx, path: str, dest: str) -> Result:
    src = _target(ctx, path)
    d = _place(dest) if dest.lower().strip().removesuffix(" folder") in _PLACES else safe_path(dest, must_exist=False)
    dst = _unique(d / src.name) if d.is_dir() else d
    safe_path(str(dst), must_exist=False)
    shutil.move(str(src), str(dst))
    ctx.remember("file", str(dst))
    return Result(True, ctx.t(f"Moved {src.name} to {dst.parent.name}.", f"{src.name} ko {dst.parent.name} mein daal diya."),
                  undo={"skill": "file_move", "args": {"path": str(dst), "dest": str(src)}})


def _copy(ctx, path: str, dest: str = "") -> Result:
    src = _target(ctx, path)
    d = _place(dest) if dest else src.parent
    dst = _unique(d / src.name)
    safe_path(str(dst), must_exist=False)
    (shutil.copytree if src.is_dir() else shutil.copy2)(str(src), str(dst))
    return Result(True, ctx.t(f"Copied to {dst.parent.name}/{dst.name}.", f"Copy bana di: {dst.parent.name}/{dst.name}."),
                  undo={"skill": "file_trash_undo", "args": {"path": str(dst)}})


def _zip(ctx, path: str) -> Result:
    src = _target(ctx, path)
    dst = _unique(src.with_suffix(".zip") if src.is_file() else src.parent / (src.name + ".zip"))
    n = 0
    with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as z:
        for f in ([src] if src.is_file() else sorted(src.rglob("*"))):
            if f.is_file() and not f.is_symlink():
                z.write(f, f.relative_to(src.parent))
                n += 1
                if n > 5000:
                    break
    return Result(True, ctx.t(f"Zipped {n} file{'s' if n != 1 else ''} into {dst.name}.", f"{n} files zip ho gayi: {dst.name}."),
                  undo={"skill": "file_trash_undo", "args": {"path": str(dst)}})


def _recent(ctx, kind: str = "") -> Result:
    hits = mdfind(kind=kind, days=3, limit=8)
    if not hits:
        return Result(True, ctx.t("No recent files.", "Haal ki koi file nahi mili."))
    ctx.remember("files", hits)
    ctx.remember("file", hits[0])
    return Result(True, "\n".join(f"{i}. {Path(h).name}" for i, h in enumerate(hits, 1)))


IT = r"(?P<p>it|this|isko|ise|iska|iski|ye|wo|this file|ye file|that file|this folder)"
MKDIR = skill(
    "folder_create", "files", "Create a new folder (Desktop by default).", _mkdir,
    examples=["create a folder called DBMS notes on desktop", "desktop pe Projects naam ka folder banao", "new folder resumes in documents"],
    params={"name": S, "where": S}, required=["name"], level="L1", priority=34,
    patterns=[r"(?:create|make|new) (?:a )?(?:new )?folder (?:called |named )?(?P<n>.+?)(?: (?:on|in) (?:the |my )?(?P<w>desktop|documents|downloads|home))?",
              r"(?:(?P<w>desktop|documents|downloads) (?:pe|par|mein|me) )?(?P<n>.+?) (?:naam ka|nam ka|name ka) folder (?:banao|bana do|create karo)(?: (?P<w2>desktop|documents|downloads) (?:pe|mein))?",
              r"(?:ek )?(?:naya )?folder bana(?:o|do) (?P<n>.+?)(?: (?P<w3>desktop|documents|downloads) (?:pe|par|mein))?"],
    parse=lambda m, c: {"name": m.group("n"), "where": m.groupdict().get("w") or m.groupdict().get("w2") or m.groupdict().get("w3") or "desktop"},
    summary=lambda a: f"New folder {a.get('name')}")
RENAME = skill(
    "file_rename", "files", "Rename a file or folder (Undo renames it back).", _rename,
    examples=["rename it to final report", "isko rename karo resume v2", "rename this file to notes"],
    params={"path": S, "new_name": S}, required=["path", "new_name"], level="L1", priority=34,
    patterns=[rf"rename {IT} (?:to|as) (?P<n>.+)", rf"{IT} (?:ko )?rename (?:karo|kardo|kar do) (?P<n>.+)", rf"{IT} (?:ka )?naam (?P<n>.+?) (?:rakho|kardo|kar do)"],
    parse=lambda m, c: {"path": m.group("p"), "new_name": m.group("n")}, summary=lambda a: f"Rename → {a.get('new_name')}")
MOVE = skill(
    "file_move", "files", "Move a file to Desktop/Documents/Downloads or a folder (Undo moves it back).", _move,
    examples=["move it to documents", "isko desktop pe daal do", "move this file to downloads"], params={"path": S, "dest": S},
    required=["path", "dest"], level="L1", priority=34,
    patterns=[rf"move {IT} to (?:the |my )?(?P<d>desktop|documents|downloads|pictures|music|movies)(?: folder)?",
              rf"{IT} (?:ko )?(?P<d>desktop|documents|downloads|pictures) (?:pe|par|mein|me) (?:daal do|daalo|move karo|rakh do|bhej do)"],
    parse=lambda m, c: {"path": m.group("p"), "dest": m.group("d")}, summary=lambda a: f"Move → {a.get('dest')}")
COPY = skill(
    "file_copy", "files", "Duplicate a file or copy it to a place.", _copy,
    examples=["make a copy of it", "isko desktop pe copy karo", "duplicate this file"], params={"path": S, "dest": S}, required=["path"],
    level="L1", priority=34,
    patterns=[rf"(?:make a copy of|duplicate|copy) {IT}(?: to (?:the )?(?P<d>desktop|documents|downloads))?",
              rf"{IT} (?:ki )?(?:copy|duplicate) (?:bana do|banao)", rf"{IT} (?:ko )?(?P<d2>desktop|documents|downloads) (?:pe|mein) copy (?:karo|kardo|kar do)"],
    parse=lambda m, c: {"path": m.group("p"), "dest": m.groupdict().get("d") or m.groupdict().get("d2") or ""})
ZIP = skill(
    "file_zip", "files", "Zip a file or folder next to it.", _zip,
    examples=["zip it", "isko zip karo", "compress this folder"], params={"path": S}, required=["path"], level="L1", priority=34,
    patterns=[rf"(?:zip|compress) {IT}(?: folder| file)?", rf"{IT} (?:ko )?(?:zip|compress) (?:karo|kardo|kar do|bana do)"],
    parse=lambda m, c: {"path": m.group("p")})
RECENT = skill(
    "recent_files", "files", "Files I changed in the last 3 days.", _recent,
    examples=["recent files", "haal hi ki files dikhao", "what was i working on"], params={"kind": S}, level="L0", priority=35,
    patterns=[r"(?:show |my )?recent (?:files|documents|docs)", r"(?:haal (?:hi )?ki|recent|nayi) files (?:dikhao|batao)", r"what was i working on"])

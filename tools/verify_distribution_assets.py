#!/usr/bin/env python3
"""Fail closed on forbidden public release contents; never print credential values."""
import argparse
import io
import pathlib
import re
import tarfile
import tempfile
import zipfile

RAW = {"agency.txt", "calendar.txt", "calendar_dates.txt", "feed_info.txt",
       "routes.txt", "stop_times.txt", "stops.txt", "trips.txt"}
FORBIDDEN_SUFFIX = {".map", ".jks", ".keystore", ".p12", ".pem", ".key",
                    ".part", ".java", ".kt", ".rs", ".ts", ".zip", ".tar",
                    ".gz", ".aab", ".apk", ".bundle"}
SECRET = re.compile(rb"(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-|ant-api\d\d-)[A-Za-z0-9_-]{30,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)")
SOURCE_MAP = re.compile(rb"(?m)(?:^\s*//[#@]\s*sourceMappingURL\s*=|/\*[#@]\s*sourceMappingURL\s*=)")
MAX_MEMBER = 64 * 1024 * 1024
MAX_TOTAL = 256 * 1024 * 1024

def inspect_members(members):
    count, total, problems = 0, 0, []
    for name, size, read in members:
        count += 1
        total += size
        p = pathlib.PurePosixPath(name)
        if p.is_absolute() or ".." in p.parts or "\\" in name:
            problems.append("unsafe member path")
            continue
        if size > MAX_MEMBER or total > MAX_TOTAL:
            raise ValueError("archive inspection size limit exceeded")
        if p.name.lower() in RAW or p.suffix.lower() in FORBIDDEN_SUFFIX or p.name.lower() in {".env", ".git", ".env.local"}:
            problems.append("forbidden file: " + str(p))
            continue
        data = read()
        if len(data) != size:
            raise ValueError("archive member size mismatch")
        if SECRET.search(data):
            problems.append("credential pattern in " + str(p))
        if p.suffix.lower() in {".js", ".mjs", ".css", ".html"} and SOURCE_MAP.search(data):
            problems.append("source map reference in " + str(p))
    if not count:
        raise ValueError("empty distribution")
    if problems:
        raise ValueError("; ".join(problems[:20]))
    return count

def check(path):
    if path.is_dir():
        def members():
            for p in sorted(path.rglob("*")):
                if p.is_symlink():
                    raise ValueError("unexpected symbolic link")
                if p.is_file():
                    yield p.relative_to(path).as_posix(), p.stat().st_size, p.read_bytes
        return inspect_members(members())
    if path.suffix == ".apk":
        with zipfile.ZipFile(path) as z:
            return inspect_members((m.filename, m.file_size, lambda m=m: z.read(m))
                                   for m in z.infolist() if not m.is_dir())
    with tarfile.open(path) as t:
        def members():
            for m in t:
                if m.isdir():
                    continue
                if not m.isfile():
                    raise ValueError("non-regular archive member")
                yield m.name, m.size, lambda m=m: t.extractfile(m).read()
        return inspect_members(members())

def self_test():
    with tempfile.TemporaryDirectory() as tmp:
        root = pathlib.Path(tmp)
        good = root / "good.apk"
        with zipfile.ZipFile(good, "w") as z:
            z.writestr("assets/timetable.json", "{}")
            z.writestr("assets/index.html", "<p>approved runtime</p>")
        assert check(good) == 2
        for name, content in [
            ("assets/trips.txt", "trip_id"),
            ("assets/app.js.map", "{}"),
            ("assets/app.js", "//# sourceMappingURL=app.js.map"),
            ("assets/config.js", "gh" + "p_" + "a"*36),
            ("assets/config.js", "-----BEGIN " + "PRIVATE KEY-----"),
            ("assets/raw.zip", "not allowed"),
            ("../unsafe", "bad path"),
        ]:
            bad = root / "bad.apk"
            with zipfile.ZipFile(bad, "w") as z:
                z.writestr(name, content)
            try:
                check(bad)
            except ValueError:
                pass
            else:
                raise AssertionError("negative fixture accepted")
        web = root / "site"
        web.mkdir()
        (web / "index.html").write_text("approved")
        assert check(web) == 1
        (web / "feed_info.txt").write_text("raw")
        try:
            check(web)
        except ValueError:
            pass
        else:
            raise AssertionError("raw feed accepted")
    print("Distribution archive self-test passed")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("paths", nargs="*", type=pathlib.Path)
    args = parser.parse_args()
    if args.self_test:
        self_test()
    for p in args.paths:
        print(p.name + ": verified " + str(check(p)) + " files")
    if not args.paths and not args.self_test:
        parser.error("supply archive or directory paths")

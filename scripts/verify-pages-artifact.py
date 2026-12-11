"""Verify the actual Pages tar archive against public staged files; no deployment."""
import argparse, hashlib, json, tarfile
from pathlib import Path, PurePosixPath
p=argparse.ArgumentParser()
p.add_argument("--root",type=Path,required=True)
p.add_argument("--archive",type=Path,required=True)
a=p.parse_args()
expected={}
for f in a.root.rglob("*"):
    assert not f.is_symlink(), "unexpected symlink"
    if not f.is_file(): continue
    rel=f.relative_to(a.root).as_posix()
    # Pinned upload-pages-artifact excludes dotfiles; .nojekyll is not needed
    # for a prebuilt custom Pages artifact.
    if any(x.startswith(".") for x in PurePosixPath(rel).parts): continue
    expected[rel]=hashlib.sha256(f.read_bytes()).hexdigest()
assert {"index.html","source-sha.txt","lite/index.html","lite/manifest.webmanifest","lite/sw.mjs","lite/offline.html"} <= expected.keys()
seen={}
with tarfile.open(a.archive,"r:*") as t:
    for item in t:
        name=item.name.removeprefix("./").rstrip("/")
        assert not item.name.startswith("/") and ".." not in PurePosixPath(name).parts
        if item.isdir(): continue
        assert item.isfile() and not item.islnk() and not item.issym(), f"not regular: {name}"
        assert name not in seen, f"duplicate: {name}"
        with t.extractfile(item) as f: seen[name]=hashlib.sha256(f.read()).hexdigest()
assert seen==expected, "Pages archive differs from staged publication files"
print("Pages archive verified:",len(seen),"files")
digest=hashlib.sha256(json.dumps(seen,sort_keys=True,separators=(",",":")).encode()).hexdigest()
print("Publish digest v1:",digest)

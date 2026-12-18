"""Review-only package: copy public runtime files from exact upstream commit."""
import argparse, ast, hashlib, json, re, subprocess, posixpath
from pathlib import Path
from urllib.parse import urlsplit
p=argparse.ArgumentParser()
p.add_argument("--source",required=True,type=Path)
p.add_argument("--sha",required=True)
p.add_argument("--output",required=True,type=Path)
a=p.parse_args()
def git(*args):
    return subprocess.check_output(["git","-C",str(a.source),*args])
assert re.fullmatch(r"[0-9a-f]{40}",a.sha)
assert git("rev-parse","HEAD").decode().strip()==a.sha
assert not a.output.exists()
top={"index.html","offline.html","manifest.webmanifest","sw.mjs","firebase-config.mjs"}
icons={"icons/"+x for x in ("tripoh-180.png","tripoh-192.png","tripoh-512.png","tripoh-maskable-512.png","tripoh-invite.jpg","tripoh-gift.svg")}
# Standard v3 public covers are an exact allowlist, never arbitrary trip photos.
covers={"icons/covers/"+f"{i:03d}.webp" for i in range(1,151)}
cover_catalog="src/cover-catalog.mjs"
files={}
cover_paths=set()
for record in git("ls-tree","-r","-z",a.sha,"--","lite").split(b"\0"):
    if not record: continue
    meta,raw=record.split(b"\t",1)
    mode,kind,oid=meta.decode().split()
    path=raw.decode().removeprefix("lite/")
    if path.startswith("icons/covers/"): cover_paths.add(path)
    if not (path in top|icons|covers or re.fullmatch(r"src/[a-zA-Z0-9_-]+\.mjs",path)): continue
    assert mode=="100644" and kind=="blob", path
    files[path]=git("cat-file","blob",oid)
assert top|icons<=files.keys(), (top|icons)-files.keys()
# Legacy revisions without the catalog retain their prior runtime package.
has_covers=cover_catalog in files
assert cover_paths==(covers if has_covers else set()), "unexpected, missing or partial cover inventory"
if has_covers:
    m=re.fullmatch(r"\s*//[^\n]*\nexport const standardCatalog\s*=\s*(\[[\s\S]*\]);\s*",files[cover_catalog].decode())
    assert m, "cover catalog is not the expected JSON array"
    catalog=json.loads(m.group(1))
    assert len(catalog)==150
    assert {item["id"] for item in catalog}=={f"cover-{i:03d}" for i in range(1,151)}
    assert {item["src"].removeprefix("./") for item in catalog}==covers
    assert len({(item["scope"],item["key"]) for item in catalog})==150
    for item in catalog:
        path="icons/covers/"+item["id"].removeprefix("cover-")+".webp"
        assert item["src"]=="./"+path, "cover ID/path mismatch"
        image=files[path]
        assert len(image)>=30 and image[:4]==b"RIFF" and image[8:16]==b"WEBPVP8 ",path
        assert int.from_bytes(image[4:8],"little")+8==len(image),path
        assert (int.from_bytes(image[26:28],"little")&0x3fff,int.from_bytes(image[28:30],"little")&0x3fff)==(384,288),path
m=re.search(r"export default Object\.freeze\((\{[\s\S]*\})\);",files["firebase-config.mjs"].decode())
assert m
cfg=json.loads(m.group(1))
assert set(cfg)=={"apiKey","authDomain","projectId","appId","kakaoJavascriptKey"}
assert cfg["projectId"]=="tripoh-4566b" and cfg["authDomain"]=="tripoh-4566b.firebaseapp.com"
for path,old,new in [
    ("index.html",b"https://ohyaksa.github.io/tripoh/lite/icons/tripoh-invite.jpg",b"https://ai-tripoh.github.io/lite/icons/tripoh-invite.jpg"),
    ("src/map-provider.mjs",b"https://ohyaksa.github.io/tripoh/",b"https://ai-tripoh.github.io/lite/")]:
    assert files[path].count(old)==1, f"URL adaptation changed: {path}"
    files[path]=files[path].replace(old,new)
manifest=json.loads(files["manifest.webmanifest"])
assert manifest["scope"]=="./" and manifest["start_url"]=="./index.html" and manifest["id"]=="./"
for icon in manifest["icons"]: assert icon["src"].removeprefix("./") in files
pattern=re.compile(r"""(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"](\.{1,2}/[^'"]+)['"]""")
for path,data in files.items():
    if not path.endswith((".mjs",".html")): continue
    txt=data.decode()
    assert not re.search(r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{25,}|github_pat_[A-Za-z0-9_]{30,}',txt), path
    for target in pattern.findall(txt):
        resolved=posixpath.normpath(posixpath.join(posixpath.dirname(path),urlsplit(target).path))
        assert resolved in files, f"missing import {path}: {resolved}"
sw=files["sw.mjs"].decode()
match=re.search(r"const assets=\[(.*?)\]\.map",sw,re.S)
assert match
# Parse the static string array and recognize only the exact deterministic cover expansion.
# No JavaScript evaluation or broad file globbing is used for deployment.
asset_text=match.group(1)
cover_expansion="...Array.from({length:150},(_,i)=>'icons/covers/'+String(i+1).padStart(3,'0')+'.webp')"
if has_covers:
    assert asset_text.count(cover_expansion)==1 and (","+cover_expansion) in asset_text, "service worker must cover exactly 150 approved paths"
    asset_text=asset_text.replace(","+cover_expansion,"",1)
else:
    assert cover_expansion not in asset_text
static_assets=ast.literal_eval("["+asset_text+"]")
assert isinstance(static_assets,list) and all(isinstance(x,str) for x in static_assets)
assert len(static_assets)==len(set(static_assets))
assert not any(x.startswith("icons/covers/") for x in static_assets)
for asset in static_assets: assert asset in files, asset
if has_covers: assert covers<=files.keys(), "missing cached cover"

root=a.output
for path,data in files.items():
    out=root/"lite"/path
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_bytes(data)
(root/"index.html").write_text('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=./lite/"><title>TripOh</title><a href="./lite/">TripOh 열기</a></html>',encoding="utf-8")
(root/".nojekyll").touch()
(root/"source-sha.txt").write_text(a.sha+"\n")
print("Package verified:",len(files),"runtime files; source",a.sha)
print("Runtime digest:",hashlib.sha256(b"".join(hashlib.sha256(files[k]).digest() for k in sorted(files))).hexdigest())

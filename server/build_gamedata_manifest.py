#!/usr/bin/env python3
"""Generate server/gamedata.json from a local directory of GTA V game data.
Example:
  python3 build_gamedata_manifest.py --source /opt/fiveind/gamedata --base-url https://cdn.growtopia.loc.cc/gamedata --version 1
If using the built-in /data/ route on this server, set --base-url http://13.55.183.221/data and copy files into server/gamedata/.
URLs stored in gamedata.json are absolute or baseUrl-relative (baseUrl + '/' + path). The client downloads file-by-file with HTTP Range/background resume into Documents/GTAV.
"""
import argparse, hashlib, json, os, time, urllib.parse
from pathlib import Path

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--source', required=True)
    ap.add_argument('--base-url', default='')
    ap.add_argument('--version', type=int, default=1)
    ap.add_argument('--label', default='GTA V Game Data')
    ap.add_argument('--description', default='Data game GTA V lengkap (common.rpf, x64, update, dlc) untuk engine NusaBay.')
    ap.add_argument('--estimated-bytes', type=int, default=21474836480)
    ap.add_argument('--required-vip', type=lambda x: str(x).lower() not in ('0','false','no'), default=True)
    ap.add_argument('--dest', default='GTAV')
    ap.add_argument('--sha', action='store_true')
    ap.add_argument('--out', default=str(Path(__file__).resolve().parent / 'gamedata.json'))
    a = ap.parse_args()
    src = Path(a.source).resolve()
    if not src.is_dir():
        raise SystemExit(f'source not a dir: {src}')
    files = []
    total = 0
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames.sort(); filenames.sort()
        for fn in filenames:
            if fn in ('.DS_Store',):
                continue
            p = Path(dirpath) / fn
            if not p.is_file():
                continue
            rel = p.relative_to(src).as_posix()
            size = p.stat().st_size
            item = {'path': rel, 'bytes': size}
            if a.base_url:
                item['url'] = a.base_url.rstrip('/') + '/' + urllib.parse.quote(rel)
            if a.sha:
                h = hashlib.sha256()
                with open(p, 'rb') as f:
                    for chunk in iter(lambda: f.read(1024 * 1024), b''):
                        h.update(chunk)
                item['sha256'] = h.hexdigest()
            files.append(item)
            total += size
    cfg = {
        'version': a.version,
        'label': a.label,
        'description': a.description,
        'estimatedBytes': a.estimated_bytes,
        'totalBytes': total,
        'requiredVip': a.required_vip,
        'dest': a.dest,
        'baseUrl': a.base_url,
        'files': files,
        'updatedAt': int(time.time()),
    }
    Path(a.out).write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'wrote {a.out}: {len(files)} files, {total} bytes ({total/1024/1024/1024:.2f} GB)')

if __name__ == '__main__':
    main()

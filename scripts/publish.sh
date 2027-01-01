#!/usr/bin/env bash
# Copy the newest signed installer from the private repo's release to the public tipan-releases repo.
# Usage: scripts/publish.sh [path to a tipan-releases clone]   (needs gh, git, python3)
set -euo pipefail
SRC=Vishal-Pund13/tipan DST=Vishal-Pund13/tipan-releases
VERSION=$(python3 -c "import json;print(json.load(open('package.json'))['version'])")
DIR=${1:-../tipan-releases}
[ -d "$DIR/.git" ] || git clone "https://github.com/$DST" "$DIR"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
gh api "repos/$SRC/releases/tags/v$VERSION" > "$TMP/release.json"
python3 -c "import json;[print(a['id'],a['name']) for a in json.load(open('$TMP/release.json'))['assets']]" | while read -r id name; do
  gh api -H 'Accept: application/octet-stream' "repos/$SRC/releases/assets/$id" > "$TMP/$name"
done
python3 - "$TMP" "$DIR" "$VERSION" "$DST" <<'P'
import glob, json, os, shutil, sys
tmp, out, version, dst = sys.argv[1:]
feed = json.load(open(f'{tmp}/latest.json')); assert feed['version'] == version
exe, = glob.glob(f'{tmp}/*-setup.exe'); name = os.path.basename(exe)
assert all(p['url'].endswith('/' + name) for p in feed['platforms'].values())
for p in feed['platforms'].values(): p['url'] = f'https://raw.githubusercontent.com/{dst}/main/{name}'
for old in glob.glob(f'{out}/*-setup.exe'): os.remove(old)   # older ones stay in git history
shutil.copy(exe, out); json.dump(feed, open(f'{out}/latest.json', 'w'), indent=2)
notes = json.load(open(f'{tmp}/release.json')).get('body') or ''
open(f'{out}/README.md', 'w').write(f'# Tipan for Windows\n\nA small, quiet notes app. [Download version {version}]({name}).\n\n## What is new in {version}\n\n{notes}\n')
P
echo "Ready in $DIR. To publish: git -C $DIR add -A && git -C $DIR commit -m 'Tipan $VERSION' && git -C $DIR push origin HEAD:main"

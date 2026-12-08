"""Refresh src/manifest.json after you edit, add or move source fragments.

Run it from the repository root after changing files under src/:

    python3 tools/refresh_manifest.py
    python3 tools/refresh_manifest.py --insert app/my_feature.js:app/08200_drafts_and_cloud_card_ui.js
    python3 tools/refresh_manifest.py --update-protected

It recomputes each fragment's size, hash and line range from the raw bytes on disk
(the same bytes tools/verify_source.py checks), then the totals. A protected range
that only moved up or down inside its file is found again by content and gets new
line numbers. A protected range whose bytes changed is refused unless you pass
--update-protected; then its hash is recomputed at the line numbers in the manifest.
The last line printed is the protected inventory signature. When it differs from
FROZEN in tools/verify_source.py, copy it there and explain the change in your PR.

Every check runs before anything is written. When the tool refuses, src/manifest.json
and both files under src/profiles/ keep their bytes.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys

LOCAL_SKIPS=('cloud/','sync/')  # tools/assemble.py leaves these fragments out of the local build

def sha(data):
    return hashlib.sha256(data).hexdigest()

def dump(value):
    return (json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode()

def signature(rows):
    return sha(json.dumps([[r['file'],r['sha256']] for r in rows],separators=(',',':')).encode())

def fragment(src,name):
    path=src/name
    if '..' in Path(name).parts or Path(name).is_absolute() or not path.is_file():
        raise ValueError('Fragment is missing: '+name)
    raw=path.read_bytes()
    if not raw.endswith(b'\n'):
        raise ValueError('Fragment must end with a newline: '+name)
    return raw

def insert(manifest,spec):
    """Register a new fragment after an existing one, in the manifest held in memory."""
    new,_,after=spec.partition(':')
    names=[row['file'] for row in manifest['fragments']]
    if not new or not after or after not in names:
        raise ValueError('Use --insert NEW:AFTER with AFTER already in the manifest: '+spec)
    if new not in names:
        manifest['fragments'].insert(names.index(after)+1,{'file':new})

def profile_candidates(src,manifest):
    """New contents of both profiles for the fragment order in the manifest."""
    names=[row['file'] for row in manifest['fragments']];files={}
    for profile in ('public','local'):
        path=src/'profiles'/f'{profile}.json'
        data=json.loads(path.read_text(encoding='utf-8'))
        data['fragments']=[n for n in names if profile=='public' or not n.startswith(LOCAL_SKIPS)]
        files[path]=dump(data)
    return files

def commit(files):
    """Write every candidate to a temporary file, then replace the real files.

    A failure before the first replace leaves every file as it was. A failure
    between replaces puts the files already replaced back to their old bytes.
    """
    files={path:data for path,data in files.items() if path.read_bytes()!=data}
    old={path:path.read_bytes() for path in files}
    temps={path:path.with_name(path.name+'.refresh-tmp') for path in files}
    done=[]
    try:
        for path,data in files.items():temps[path].write_bytes(data)
        for path in files:
            os.replace(temps[path],path);done.append(path)
    except OSError:
        for path in done:
            temps[path].write_bytes(old[path]);os.replace(temps[path],path)
        raise
    finally:
        for temp in temps.values():temp.unlink(missing_ok=True)

def refresh_fragments(src,manifest):
    changed=[];line=1;total=0
    for index,row in enumerate(manifest['fragments']):
        raw=fragment(src,row['file']);count=raw.count(b'\n')
        fresh=dict(file=row['file'],start_line=line,end_line=line+count-1,bytes=len(raw),sha256=sha(raw))
        if row.get('sha256')!=fresh['sha256']:changed.append(row['file'])
        manifest['fragments'][index]=fresh
        line+=count;total+=len(raw)
    manifest['total_lines']=line-1;manifest['total_bytes']=total
    return changed

def refresh_protected(src,manifest,update):
    moved=[];rehashed=[];refused=[]
    for row in manifest['protected_ranges']:
        name=row['file'];lines=fragment(src,name).splitlines(keepends=True)
        start,end=row['start_line'],row['end_line'];size=end-start+1
        def digest(first):
            return sha(b''.join(lines[first-1:first-1+size]))
        inside=type(start) is int and type(end) is int and 1<=start<=end<=len(lines)
        if inside and digest(start)==row['sha256']:continue
        found=[first for first in range(1,len(lines)-size+2) if digest(first)==row['sha256']] if size>0 else []
        if len(found)==1:
            row.update(start_line=found[0],end_line=found[0]+size-1);moved.append(name)
        elif update and inside:
            row['sha256']=digest(start);rehashed.append(name)
        else:
            refused.append(f'{name} lines {start}-{end}')
    return moved,rehashed,refused

def refresh(root,inserts=(),update=False,out=sys.stdout):
    """Rewrite the manifest under root, and both profiles when a fragment is inserted.

    Nothing is written until every check has passed. Returns the protected inventory signature.
    """
    src=Path(root)/'src';path=src/'manifest.json'
    manifest=json.loads(path.read_text(encoding='utf-8'))
    for spec in inserts:insert(manifest,spec)
    files=profile_candidates(src,manifest) if inserts else {}
    changed=refresh_fragments(src,manifest)
    moved,rehashed,refused=refresh_protected(src,manifest,update)
    if refused:
        raise ValueError('Protected bytes changed (frozen block). If you mean it, fix the line numbers in src/manifest.json '
                         'when the block grew or shrank, then run again with --update-protected: '+'; '.join(refused))
    files[path]=dump(manifest)
    commit(files)
    print(f"fragments: {len(manifest['fragments'])}, updated: {len(changed)}",file=out)
    for name in changed:print('  updated '+name,file=out)
    for name in moved:print('  protected range moved in '+name,file=out)
    for name in rehashed:print('  protected range rehashed in '+name,file=out)
    value=signature(manifest['protected_ranges'])
    verifier=Path(root)/'tools/verify_source.py'
    pinned=re.search(r"^FROZEN = '([0-9a-f]{64})'",verifier.read_text(encoding='utf-8'),re.M) if verifier.is_file() else None
    if pinned and pinned.group(1)!=value:
        print('protected inventory signature changed: set FROZEN in tools/verify_source.py to the value below',file=out)
    else:
        print('protected inventory signature:',file=out)
    print(value,file=out)
    return value

def main():
    parser=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--root',type=Path,default=Path(__file__).resolve().parents[1],help='repository root (default: this checkout)')
    parser.add_argument('--insert',action='append',default=[],metavar='NEW:AFTER',help='register a new fragment after an existing one')
    parser.add_argument('--update-protected',action='store_true',help='accept changed bytes inside a frozen block')
    args=parser.parse_args()
    try:refresh(args.root,args.insert,args.update_protected)
    except (ValueError,OSError) as error:
        print('refresh_manifest: '+str(error),file=sys.stderr);return 1
    return 0

if __name__=='__main__':sys.exit(main())

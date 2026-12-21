"""Rebuild both clients twice and validate source and artifact boundaries."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
sys.path.insert(0,str(Path(__file__).resolve().parent))
import assemble
import profile_checks as checks

FROZEN = '54d127f215f8316054adc0597053efe1f3ba0389b15525843461e7e224ef033a'
FROZEN_COUNT = 56
# Directory notes that live next to the fragments. They are not part of any build.
README_DIRS = ('app','attachments','cache','cloud','companion','compat','content','data','display','entry','mvu',
               'providers','sandbox','scripts','shell','store','sync','tavern','ui','vendor')
README_FILES = tuple(name+'/README.md' for name in README_DIRS)

def protected_slice(row):
    """Return the registered protected bytes, or fail when the reference is not intact."""
    name=row['file']
    path=assemble.SRC/name
    checks.require(path.is_file(),'Protected file is missing: '+name)
    lines=path.read_bytes().splitlines(keepends=True)
    start,end=row['start_line'],row['end_line']
    checks.require(type(start) is int and type(end) is int and 1<=start<=end<=len(lines),'Protected coordinates out of range in '+name)
    frozen=b''.join(lines[start-1:end])
    checks.require(checks.sha(frozen)==row['sha256'],'Protected bytes changed in '+name)
    return frozen

def verify_protected(manifest,selections):
    """Check every frozen range globally, then in each profile that selects its fragment.

    selections maps each open profile to its ordered fragment list. A range is never
    skipped because one profile leaves its fragment out: it must exist in the manifest,
    be used by at least one profile, and be verified in every profile that uses it.
    """
    protected=manifest['protected_ranges']
    signature=[[r['file'],r['sha256']] for r in protected]
    checks.require(checks.sha(json.dumps(signature,separators=(',',':')).encode())==FROZEN,'Protected inventory changed')
    checks.require(len(protected)==FROZEN_COUNT,'Protected inventory size changed')
    names={f['file'] for f in manifest['fragments']}
    done=set()
    for index,row in enumerate(protected):
        name=row['file']
        checks.require(name in names,'Protected file is not in the manifest: '+name)
        users=[profile for profile,selected in selections.items() if name in selected]
        checks.require(users,'Protected file is not used by any open profile: '+name)
        frozen=protected_slice(row)
        for profile in users:
            checks.require(frozen in assemble.fragment_bytes(name,profile),f'Protected bytes are not preserved in the {profile} build: {name}')
        done.add(index)
    checks.require(done==set(range(FROZEN_COUNT)),'Protected ranges were left unverified')
    return len(done)

def verify_fragments(manifest):
    """Check that every fragment row matches the bytes on disk. tools/refresh_manifest.py rewrites these rows."""
    line=1
    total=0
    for row in manifest['fragments']:
        raw=(assemble.SRC/row['file']).read_bytes()
        count=raw.count(b'\n')
        checks.require(raw.endswith(b'\n') and row==dict(file=row['file'],start_line=line,end_line=line+count-1,bytes=len(raw),sha256=checks.sha(raw)),f"Manifest mismatch in {row['file']}")
        total+=len(raw)
        line+=count
    checks.require(total==manifest['total_bytes'] and line-1==manifest['total_lines'],'Invalid manifest totals')

def verify():
    manifest=json.loads((assemble.SRC/'manifest.json').read_text())
    selections={profile:assemble.profile_files(profile,manifest) for profile in assemble.PROFILES}
    print('protected ranges verified:',verify_protected(manifest,selections),flush=True)
    embedded=(assemble.ROOT/'dev/script-sandbox-v0291.js').read_bytes()
    verify_fragments(manifest)
    names={f['file'] for f in manifest['fragments']}
    extras={'manifest.json','profiles/local.json','profiles/public.json','site/worker.mjs','sandbox-v026.html',*README_FILES}
    checks.require(set(checks.file_inventory(assemble.SRC))==names|extras,'Unexpected source inventory')
    with tempfile.TemporaryDirectory() as work:
        for profile in assemble.PROFILES:
            first,repeat=[assemble.build(profile,Path(work)/folder) for folder in ('first','repeat')]
            folder=Path(work)/'first'/profile
            files=checks.file_inventory(folder)
            checks.require(files==checks.file_inventory(Path(work)/'repeat'/profile),'Build is not repeatable')
            page=first.read_bytes()
            loader=first.with_name('sandbox-v026.html').read_bytes()
            checks.require(page.count(embedded)==1 and embedded,'Embedded sandbox mismatch')
            checks.check_embedded_pdf(page)
            checks.require_open_source_clean(profile,checks.scan_open_source(files))
            checks.require(not checks.scan_interface_text(page,loader),'Forbidden interface text')
            for data,count in ((page,6),(loader,1)):
                scripts=checks.executable_scripts(data)
                checks.require(len(scripts)==count,'Unexpected script inventory')
                for kind,source in scripts:
                    subprocess.run(['node','--check','--input-type='+('module' if kind=='module' else 'commonjs')],input=source.encode(),check=True)
            if profile=='local':
                hits,_=checks.scan_local(checks.local_artifact_fragments(page,manifest),loader)
                checks.require_local_clean(hits)
            else:
                checks.require(not any(w.encode() in page+loader for w in checks.BANNED),'Public profile contains restricted features')
                checks.check_site(files)
                subprocess.run(['node','--check',str(folder/'worker.mjs')],check=True)
            print(profile,checks.sha(page))
if __name__=='__main__':verify()

"""Check required files and ZIP metadata, rebuild expected bytes and scan unpacked archives."""
import argparse
import codecs
import json
from pathlib import Path
import tempfile
import zipfile
from package_release import build,check_required,contents,KINDS,requirements,version
from scan_open import scan

def structure(root,archives):
    """Checks that depend only on the archive and the version-controlled requirements."""
    spec=requirements(root)
    # Exactly the registered packages: a leftover ZIP of a retired kind is an error, not ignored.
    expected={f'SlothTale-{version(root)}-{kind}.zip' for kind in KINDS}
    extra=sorted(p.name for p in archives.glob('*.zip') if p.name not in expected)
    if extra:raise ValueError('Unexpected archive: '+', '.join(extra))
    for kind in KINDS:
        title=f'SlothTale-{version(root)}-{kind}'
        path=archives/(title+'.zip')
        if not path.is_file():raise ValueError('Missing archive: '+path.name)
        with zipfile.ZipFile(path) as z:
            names=[]
            for info in z.infolist():
                if not info.filename.startswith(title+'/') or info.is_dir():raise ValueError(f'Unexpected archive member ({kind})')
                if info.create_system!=3:raise ValueError(f'Archive member is not marked as Unix ({kind}): '+info.filename[len(title)+1:])
                names.append(info.filename[len(title)+1:])
            if len(names)!=len(set(names)):raise ValueError(f'Duplicate archive member ({kind})')
            check_required(root,kind,names,spec)

def check(root,archives,denylist=None,generic=False,default_lang='au'):
    structure(root,archives)
    with tempfile.TemporaryDirectory() as work:
        base=Path(work)
        build(root,base/'build',default_lang)
        launcher=json.loads((root/'packaging/launcher/launcher-files.json').read_text())
        for kind in KINDS:
            title=f'SlothTale-{version(root)}-{kind}'
            files,executables=contents(root,base/'build',kind)
            out=base/'unpacked'/title
            with zipfile.ZipFile(archives/(title+'.zip')) as z:
                if sorted(z.namelist())!=sorted(title+'/'+n for n in files):raise ValueError('Unexpected archive member list')
                for name,source in files.items():
                    info=z.getinfo(title+'/'+name)
                    expected_mode=0o100755 if name in executables else 0o100644
                    if info.external_attr>>16!=expected_mode:raise ValueError('Wrong mode: '+name)
                    data=z.read(info)
                    if source.read_bytes()!=data:raise ValueError('Bytes differ: '+name)
                    path=out/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data)
            if kind!='site':
                for row in launcher['files']:
                    raw=(out/row['name']).read_bytes()
                    if raw.startswith(codecs.BOM_UTF8)!=(row['encoding']=='utf-8-bom'):raise ValueError('Wrong launcher BOM')
                    if row['line_endings']=='crlf' and (b'\r\n' not in raw or b'\n' in raw.replace(b'\r\n',b'')):raise ValueError('Wrong launcher CRLF')
                    if row['line_endings']=='lf' and b'\r' in raw:raise ValueError('Wrong launcher LF')
            report=scan(out,denylist,generic)
            print(json.dumps(dict(package=title,files=len(files),**report),ensure_ascii=False))
            if report['hits']:raise ValueError('Release privacy scan failed')
if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('root',type=Path);ap.add_argument('archives',type=Path)
    mode=ap.add_mutually_exclusive_group();mode.add_argument('--denylist',type=Path);mode.add_argument('--generic-only',action='store_true')
    ap.add_argument('--default-lang',choices=('zh','en','au'),default='au')
    a=ap.parse_args();check(a.root.resolve(),a.archives.resolve(),a.denylist,a.generic_only,a.default_lang)

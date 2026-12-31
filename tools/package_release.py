"""Build and write deterministic release ZIPs from a clean open checkout."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile

# Two downloads: the client (the public build, started on this computer) and the self-hosted site.
# The local build stays in the repository for tests and verification; it is not packaged.
KINDS=('client','site')
REQUIREMENTS='packaging/release-requirements.json'
def version(root):
    value=json.loads((root/'dev/test-version.json').read_text())['current']
    if not re.fullmatch(r'v\d+\.\d+\.\d+',value):raise ValueError('Invalid release version')
    return value

def tree(directory,prefix=''):
    return {prefix+p.relative_to(directory).as_posix():p for p in sorted(directory.rglob('*')) if p.is_file()}

def build(root,dest,default_lang='au'):
    # Both packages come from the public build.
    subprocess.run([sys.executable,'-B',str(root/'tools/assemble.py'),'--profile','public','--output',str(dest),
                    '--default-lang',default_lang],check=True)

def requirements(root):
    """Load the version-controlled list of files every package must contain."""
    path=root/REQUIREMENTS
    if not path.is_file():raise ValueError('Missing release requirements: '+REQUIREMENTS)
    spec=json.loads(path.read_text(encoding='utf-8'))
    if spec.get('schema')!=1 or set(spec.get('packages',{}))!=set(KINDS) or not spec.get('all_packages') or not spec.get('forbidden_directories'):
        raise ValueError('Invalid release requirements')
    return spec

def read_json(path):
    return json.loads(path.read_text(encoding='utf-8')) if path.is_file() else {}

def registered(root,kind):
    """Files that other registries in the checkout say must ship in this package."""
    names=set()
    notices=root/'THIRD_PARTY_NOTICES.md'
    if notices.is_file():names.update(re.findall(r'(?<![\w./-])licenses/[A-Za-z0-9._-]+',notices.read_text(encoding='utf-8')))
    names.update(tree(root/'licenses','licenses/'))
    plugins='public/plugins/' if kind=='site' else 'plugins/'
    names.update(plugins+row['file'] for row in read_json(root/'plugins-v026/plugins.json').get('plugins',[]))
    if kind=='site':
        names.update(tree(root/'site-template/migrations','migrations/'))
    else:
        names.update(row['name'] for row in read_json(root/'packaging/launcher/launcher-files.json').get('files',[]))
        # The client package ships the whole examples directory, so every file in it must be listed.
        names.update(tree(root/'examples','examples/'))
    return names

def forbidden_members(spec,names):
    banned=set(spec['forbidden_directories'])
    return sorted(n for n in names if banned.intersection(Path(n).parts))

def check_required(root,kind,names,spec=None):
    """Fail with the exact paths when a package lacks a required file or holds a banned directory."""
    spec=spec or requirements(root)
    names=set(names)
    required=[*spec['all_packages'],*spec['packages'][kind]]
    unlisted=sorted(registered(root,kind)-set(required))
    if unlisted:raise ValueError(f'{REQUIREMENTS} does not list ({kind}): '+', '.join(unlisted))
    missing=sorted(set(required)-names)
    if missing:raise ValueError(f'Missing required release asset ({kind}): '+', '.join(missing))
    banned=forbidden_members(spec,names)
    if banned:raise ValueError(f'Forbidden directory in release ({kind}): '+', '.join(banned))

def contents(root,built,kind):
    licenses={'LICENSE':root/'LICENSE','THIRD_PARTY_NOTICES.md':root/'THIRD_PARTY_NOTICES.md',**tree(root/'licenses','licenses/')}
    executables=set()
    if kind=='site':
        files={**tree(built/'public'),**licenses}
    else:
        page=built/'public/public'
        # _headers is the same file the site package ships in public/: a static host that reads it
        # (for example Cloudflare Pages) then sends the sandbox loader's response header. The launchers ignore it.
        files={n:page/n for n in ('index.html','sandbox-v026.html','_headers')}
        files.update(tree(page/'plugins','plugins/'))
        files.update(licenses)
        files.update(tree(root/'examples','examples/'))
        files['使用说明.md']=root/'packaging/使用说明.md'
        directory=root/'packaging/launcher'
        for row in read_json(directory/'launcher-files.json').get('files',[]):
            name=row['name']
            if Path(name).name!=name:raise ValueError('Invalid launcher name')
            files[name]=directory/name
            if row['executable']:executables.add(name)
    # A listed file that is absent on disk is reported by check_required, with its path.
    files={name:path for name,path in files.items() if path.is_file()}
    return files,executables

def package(root,dest,denylist=None,generic=False,default_lang='au'):
    root=root.resolve();dest.mkdir(parents=True,exist_ok=True)
    spec=requirements(root)
    with tempfile.TemporaryDirectory() as work:
        built=Path(work)
        build(root,built,default_lang)
        with tempfile.TemporaryDirectory(dir=dest) as stage:
            for kind in KINDS:
                title=f'SlothTale-{version(root)}-{kind}'
                files,executables=contents(root,built,kind)
                check_required(root,kind,files,spec)
                with zipfile.ZipFile(Path(stage)/(title+'.zip'),'w') as archive:
                    for name,path in sorted(files.items()):
                        info=zipfile.ZipInfo(title+'/'+name,(1980,1,1,0,0,0))
                        info.create_system=3
                        info.external_attr=(0o100755 if name in executables else 0o100644)<<16
                        info.compress_type=zipfile.ZIP_DEFLATED
                        archive.writestr(info,path.read_bytes())
            from open_package_integrity import check
            check(root,Path(stage),denylist,generic,default_lang)
            for path in sorted(Path(stage).iterdir()):path.replace(dest/path.name)
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root',type=Path);parser.add_argument('output',type=Path)
    mode=parser.add_mutually_exclusive_group();mode.add_argument('--denylist',type=Path);mode.add_argument('--generic-only',action='store_true')
    parser.add_argument('--default-lang',choices=('zh','en','au'),default='au')
    args=parser.parse_args();package(args.root,args.output,args.denylist,args.generic_only,args.default_lang)

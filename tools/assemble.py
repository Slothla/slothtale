"""Build the two open SlothTale clients. Output is disposable."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
from web_offline import write_offline

ROOT=Path(__file__).resolve().parents[1]
SRC=ROOT/'src'
PROFILES=('public','local')
EXCLUDED=('node_modules','.wrangler','__pycache__')
# Same build tag as the private assembler: a same-length fingerprint of the page, computed with the token in place.
BUILD_TOKEN=b'@SRCFP@'
MARKER=re.compile(rb'(/\*@|<!--@)(?:(if:site|else|endif)(\*/|-->))?')

def project(raw,profile):
    if profile not in PROFILES:raise ValueError('Unsupported profile')
    result=bytearray();position=0;block=None;alternative=False
    for match in MARKER.finditer(raw):
        if block is None or (profile=='local')==alternative:result.extend(raw[position:match.start()])
        opener,cmd,end=match.groups()
        if not cmd or (opener==b'/*@')!=(end==b'*/'):raise ValueError('Invalid source marker')
        if cmd==b'if:site' and block is None:block=opener;alternative=False
        elif cmd==b'else' and block==opener and not alternative:alternative=True
        elif cmd==b'endif' and block==opener:block=None
        else:raise ValueError('Unbalanced source markers')
        position=match.end()
    if block is not None:raise ValueError('Unclosed site branch')
    return bytes(result)+raw[position:]

def profile_files(profile,manifest):
    names=json.loads((SRC/'profiles'/f'{profile}.json').read_text())['fragments']
    expected=[f['file'] for f in manifest['fragments'] if profile=='public' or not f['file'].startswith(('cloud/','sync/'))]
    if names!=expected or len(names)!=len(set(names)):raise ValueError('Profile membership/order mismatch')
    return names

def fragment_bytes(name,profile,ranges=()):
    p=SRC/name
    if p.resolve()!=p or not p.is_relative_to(SRC) or '..' in Path(name).parts:raise ValueError('Invalid fragment path')
    return project(p.read_bytes(),profile)

def stamp_build(data):
    if data.count(BUILD_TOKEN)!=1:return data
    return data.replace(BUILD_TOKEN,hashlib.sha256(data).hexdigest()[:len(BUILD_TOKEN)].encode())

def build(profile,output):
    if profile not in PROFILES:raise ValueError('Unsupported profile')
    folder=output/profile
    web=folder/'public' if profile=='public' else folder
    if folder.exists() and any(folder.iterdir()):raise ValueError('Use an empty profile build directory')
    web.mkdir(parents=True,exist_ok=True)
    if profile=='public':
        # Installed dependencies and tool caches never belong in a build or a download.
        shutil.copytree(ROOT/'site-template',folder,dirs_exist_ok=True,ignore=shutil.ignore_patterns(*EXCLUDED))
        (folder/'worker.mjs').write_bytes(fragment_bytes('site/worker.mjs',profile))
    manifest=json.loads((SRC/'manifest.json').read_text())
    page=web/'index.html'
    page.write_bytes(stamp_build(b''.join(fragment_bytes(n,profile) for n in profile_files(profile,manifest))))
    shutil.copyfile(SRC/'sandbox-v026.html',web/'sandbox-v026.html')
    shutil.copytree(ROOT/'plugins-v026',web/'plugins')
    if profile=='public':write_offline(web)
    return page

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile',choices=PROFILES,required=True)
    parser.add_argument('--output',type=Path,default=ROOT/'build')
    args=parser.parse_args();print(build(args.profile,args.output))

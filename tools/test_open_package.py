"""Controls for the two download packages (client and site). Run inside an open checkout.

Every case works on a temporary copy of the checkout and scans with the generic
rules only; the full private scan belongs to the maintainers' release gate.
"""
import codecs
import contextlib
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
import package_release
from package_release import package,KINDS,REQUIREMENTS,version
from open_package_integrity import check

ROOT=Path(__file__).resolve().parents[1]
PARTS=('src','tools','site-template','plugins-v026','licenses','examples','packaging')
# One representative per required category: path inside the package -> path in the checkout.
SOURCE_CASES={
    'client':{
        # One source file feeds both packages. Packaging stops at the first package that lacks it, which is the
        # client, so the case is listed here; the site's own copy is covered by ARCHIVE_CASES below.
        '_headers':'site-template/public/_headers',
        'LICENSE':'LICENSE',
        'THIRD_PARTY_NOTICES.md':'THIRD_PARTY_NOTICES.md',
        'licenses/jose.txt':'licenses/jose.txt',
        'plugins/plugins.json':'plugins-v026/plugins.json',
        'plugins/jquery-3.7.1.js':'plugins-v026/jquery-3.7.1.js',
        'Start_macOS.command':'packaging/launcher/Start_macOS.command',
        'local-server.ps1':'packaging/launcher/local-server.ps1',
        '使用说明.md':'packaging/使用说明.md',
        'examples/starter/Zhou_Chi/01_APD.txt':'examples/starter/Zhou_Chi/01_APD.txt',
        'examples/advanced/Sola_Vale/07_Tracker.txt':'examples/advanced/Sola_Vale/07_Tracker.txt',
    },
    'site':{
        'schema.sql':'site-template/schema.sql',
        'migrations/0001_companion_archives.sql':'site-template/migrations/0001_companion_archives.sql',
        'package.json':'site-template/package.json',
        'package-lock.json':'site-template/package-lock.json',
        'wrangler.jsonc':'site-template/wrangler.jsonc',
        '部署说明.txt':'site-template/部署说明.txt',
    },
}
# Built files cannot be absent from a successful build, so they are removed from a finished ZIP.
ARCHIVE_CASES={
    'client':('index.html','sandbox-v026.html','_headers','LICENSE','THIRD_PARTY_NOTICES.md','licenses/Acorn-LICENSE.txt','plugins/mizuki-tavern-helper.js',
              'start_linux.sh','使用说明.md','examples/README.md'),
    'site':('public/index.html','public/sandbox-v026.html','public/_headers','public/sw.js','public/version.json','worker.mjs','schema.sql',
            'migrations/0001_companion_archives.sql','package.json','package-lock.json','wrangler.jsonc','部署说明.txt','licenses/PDFjs-LICENSE.txt'),
}

# The maintainers' repository is recognised by its own build profile, which the exporter refuses to
# copy, so an open checkout never has it. Nothing these controls protect decides whether they run:
# an open checkout without LICENSE or the requirements list fails here instead of being skipped.
MAINTAINER_PROFILE='src/profiles/'+'private'+'.json'
ENTRY_CASES=('LICENSE',REQUIREMENTS)

@unittest.skipIf((ROOT/MAINTAINER_PROFILE).is_file(),'run inside an exported open checkout')
class PackageControls(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        for name in ENTRY_CASES:
            if not (ROOT/name).is_file():raise AssertionError('Open checkout lacks a required file: '+name)
        cls.shared=tempfile.TemporaryDirectory();cls.addClassCleanup(cls.shared.cleanup)
        cls.good=Path(cls.shared.name)/'archives'
        with contextlib.redirect_stdout(io.StringIO()):package(ROOT,cls.good,generic=True)
    def copy(self):
        work=tempfile.TemporaryDirectory();self.addCleanup(work.cleanup)
        tree=Path(work.name)/'tree'
        ignore=shutil.ignore_patterns('node_modules','.wrangler','__pycache__')
        for name in PARTS:shutil.copytree(ROOT/name,tree/name,ignore=ignore)
        for name in ('LICENSE','THIRD_PARTY_NOTICES.md','dev/test-version.json'):
            (tree/name).parent.mkdir(exist_ok=True);shutil.copyfile(ROOT/name,tree/name)
        return tree
    def build_packages(self,tree):
        out=tree.parent/'archives'
        with contextlib.redirect_stdout(io.StringIO()):package(tree,out,generic=True)
        return out
    def archives(self,kind=None,change=None):
        """Copy the good archives; `change(info,data)` may edit or drop (return None) members of one kind."""
        work=tempfile.TemporaryDirectory();self.addCleanup(work.cleanup)
        folder=Path(work.name)
        for path in self.good.glob('*.zip'):
            if kind is None or not path.name.endswith(f'-{kind}.zip'):
                shutil.copyfile(path,folder/path.name);continue
            with zipfile.ZipFile(path) as old,zipfile.ZipFile(folder/path.name,'w') as new:
                for info in old.infolist():
                    result=change(info,old.read(info))
                    if result is not None:new.writestr(*result)
        return folder
    def title(self,kind):return f'SlothTale-{version(ROOT)}-{kind}'
    def verify(self,folder):
        with contextlib.redirect_stdout(io.StringIO()):check(ROOT,folder,generic=True)

    def test_two_packages_pass(self):
        self.assertEqual(KINDS,('client','site'))
        self.assertEqual(sorted(p.name for p in self.good.iterdir()),[self.title('client')+'.zip',self.title('site')+'.zip'])
        self.verify(self.good)
        spec=package_release.requirements(ROOT)
        for kind in KINDS:
            with zipfile.ZipFile(self.good/(self.title(kind)+'.zip')) as z:
                names={n[len(self.title(kind))+1:] for n in z.namelist()}
                self.assertLessEqual({*spec['all_packages'],*spec['packages'][kind]},names)
                self.assertTrue(all(i.create_system==3 for i in z.infolist()))
                self.assertFalse(package_release.forbidden_members(spec,names))
    def test_downloads_only_change_the_public_build_language_marker(self):
        # The client download carries the page with sync; the local build is not packaged.
        built=Path(self.shared.name)/'built'
        for profile in ('public','local'):
            subprocess.run([sys.executable,'-B',str(ROOT/'tools/assemble.py'),'--profile',profile,'--output',str(built)],check=True,capture_output=True)
        public=(built/'public/public/index.html').read_bytes();local=(built/'local/index.html').read_bytes()
        self.assertNotEqual(public,local)
        engine=(ROOT/'src/data/21332_attachment_pdf_engine.html').read_bytes()
        for page in (public,local):
            self.assertEqual(page.count(engine),1)
        marker=b"const SLOTH_DEFAULT_LANG='au';"
        for kind,name in (('client','index.html'),('site','public/index.html')):
            with self.subTest(kind=kind),zipfile.ZipFile(self.good/(self.title(kind)+'.zip')) as z:
                page=z.read(self.title(kind)+'/'+name)
                self.assertEqual(page.count(marker),1)
                self.assertEqual(page.replace(marker,b"const SLOTH_DEFAULT_LANG='zh';"),public)
                if kind=='site':
                    version_data=json.loads(z.read(self.title(kind)+'/public/version.json'))
                    self.assertEqual(version_data['hash'],hashlib.sha256(page).hexdigest())
        with zipfile.ZipFile(self.good/(self.title('site')+'.zip')) as z:
            site_headers=z.read(self.title('site')+'/public/_headers')
        # The client ships the same _headers as the site, next to its index.html, so it can go on a static host as is.
        with zipfile.ZipFile(self.good/(self.title('client')+'.zip')) as z:
            self.assertEqual(z.read(self.title('client')+'/_headers'),site_headers)
        self.assertEqual(site_headers,(ROOT/'site-template/public/_headers').read_bytes())
        self.assertIn(b'/sandbox-v026.html\n  Connection-Allowlist: ()',site_headers)
    def test_retired_package_kinds_are_rejected(self):
        # A leftover ZIP of a retired kind next to the two good ones fails the check.
        for kind in ('local','public-client'):
            with self.subTest(archive=kind):
                folder=self.archives()
                shutil.copyfile(folder/(self.title('client')+'.zip'),folder/(self.title(kind)+'.zip'))
                with self.assertRaisesRegex(ValueError,'Unexpected archive: '+re.escape(self.title(kind)+'.zip')+'$'):self.verify(folder)
        # A requirements list that still registers a retired kind is invalid.
        for kind in ('local','public-client'):
            with self.subTest(requirements=kind):
                tree=self.copy();path=tree/REQUIREMENTS
                spec=json.loads(path.read_text(encoding='utf-8'));spec['packages'][kind]=spec['packages']['client']
                path.write_text(json.dumps(spec,ensure_ascii=False),encoding='utf-8')
                with self.assertRaisesRegex(ValueError,'Invalid release requirements'):self.build_packages(tree)
                self.assertFalse(any((tree.parent/'archives').glob('*.zip')))
    def test_missing_source_file_fails_with_its_path(self):
        for kind,cases in SOURCE_CASES.items():
            for member,source in cases.items():
                with self.subTest(kind=kind,member=member):
                    tree=self.copy();(tree/source).unlink()
                    with self.assertRaises(ValueError) as caught:self.build_packages(tree)
                    self.assertIn('Missing required release asset',str(caught.exception))
                    self.assertIn(member,str(caught.exception))
                    self.assertFalse(any((tree.parent/'archives').glob('*.zip')))
    def test_missing_archive_member_fails_with_its_path(self):
        for kind,members in ARCHIVE_CASES.items():
            for member in members:
                with self.subTest(kind=kind,member=member):
                    target=self.title(kind)+'/'+member
                    folder=self.archives(kind,lambda info,data:None if info.filename==target else (info,data))
                    with self.assertRaisesRegex(ValueError,r'Missing required release asset \('+kind+r'\): '+member.replace('.',r'\.')+'$'):
                        self.verify(folder)
    def test_entry_fails_when_license_or_requirements_are_absent(self):
        # The whole file is run as CI runs it, in a copy that lacks one item: it must fail, not skip.
        for name in ENTRY_CASES:
            with self.subTest(name=name):
                tree=self.copy();(tree/name).unlink()
                result=subprocess.run([sys.executable,'-B',str(tree/'tools/test_open_package.py')],cwd=tree,capture_output=True,text=True)
                self.assertNotEqual(result.returncode,0,result.stderr[-2000:])
                self.assertIn('Open checkout lacks a required file: '+name,result.stderr)
                self.assertNotIn('skipped',result.stderr)
    def test_requirements_file_is_mandatory(self):
        tree=self.copy();(tree/REQUIREMENTS).unlink()
        with self.assertRaisesRegex(ValueError,'Missing release requirements'):self.build_packages(tree)
    def test_new_license_or_migration_must_be_listed(self):
        for name,kinds in (('licenses/extra.txt','client'),('site-template/migrations/0002_extra.sql','site'),
                           ('examples/starter/Zhou_Chi/08_Extra.txt','client'),('examples/extra/README.md','client')):
            with self.subTest(name=name):
                tree=self.copy();(tree/name).parent.mkdir(parents=True,exist_ok=True);(tree/name).write_text('-- synthetic\n')
                listed=name.removeprefix('site-template/')
                with self.assertRaisesRegex(ValueError,r'does not list \('+kinds+r'\): '+re.escape(listed)+'$'):self.build_packages(tree)
                self.assertFalse(any((tree.parent/'archives').glob('*.zip')))
        tree=self.copy()
        with (tree/'THIRD_PARTY_NOTICES.md').open('a',encoding='utf-8') as stream:stream.write('\n| Synthetic | 1 | test | MIT · licenses/synthetic.txt |\n')
        with self.assertRaisesRegex(ValueError,'does not list.*licenses/synthetic.txt'):self.build_packages(tree)
    def test_installed_dependencies_stay_out(self):
        tree=self.copy()
        for name in ('node_modules/synthetic/index.js','.wrangler/state/cache.txt'):
            path=tree/'site-template'/name;path.parent.mkdir(parents=True);path.write_text('synthetic\n')
        built=tree.parent/'built'
        subprocess.run([sys.executable,'-B',str(tree/'tools/assemble.py'),'--profile','public','--output',str(built)],check=True,capture_output=True)
        self.assertEqual([p for p in built.rglob('*') if p.name in ('node_modules','.wrangler')],[])
        out=self.build_packages(tree)
        for path in out.glob('*.zip'):
            with zipfile.ZipFile(path) as z:
                self.assertFalse([n for n in z.namelist() if 'node_modules' in n or '.wrangler' in n])
    def test_archive_with_dependency_directory_is_rejected(self):
        folder=self.archives()
        path=folder/(self.title('site')+'.zip')
        with zipfile.ZipFile(path,'a') as z:
            info=zipfile.ZipInfo(self.title('site')+'/node_modules/synthetic/index.js',(1980,1,1,0,0,0))
            info.create_system=3;info.external_attr=0o100644<<16
            z.writestr(info,b'synthetic\n')
        with self.assertRaisesRegex(ValueError,r'Forbidden directory in release \(site\): node_modules/synthetic/index.js'):self.verify(folder)
    def test_archive_must_be_marked_unix(self):
        def change(info,data):
            info.create_system=0
            return info,data
        with self.assertRaisesRegex(ValueError,'not marked as Unix'):self.verify(self.archives('client',change))
    def test_launcher_mode_is_checked(self):
        def change(info,data):
            if info.filename.endswith(('.command','.sh')):info.external_attr=0o100644<<16
            return info,data
        with self.assertRaisesRegex(ValueError,'Wrong mode'):self.verify(self.archives('client',change))
    def test_launcher_bom_and_line_endings_are_checked(self):
        cases=(('local-server.ps1',lambda raw:raw[len(codecs.BOM_UTF8):],'Wrong launcher BOM'),
               ('Start_Windows.bat',lambda raw:raw.replace(b'\r\n',b'\n'),'Wrong launcher CRLF'),
               ('start_linux.sh',lambda raw:raw.replace(b'\n',b'\r\n'),'Wrong launcher LF'))
        for name,edit,message in cases:
            with self.subTest(name=name):
                tree=self.copy();path=tree/'packaging/launcher'/name;raw=path.read_bytes()
                self.assertNotEqual(edit(raw),raw);path.write_bytes(edit(raw))
                with self.assertRaisesRegex(ValueError,message):self.build_packages(tree)
    def test_changed_bytes_are_rejected(self):
        def change(info,data):
            return (info,data+b'\n') if info.filename.endswith('/LICENSE') else (info,data)
        with self.assertRaisesRegex(ValueError,'Bytes differ: LICENSE'):self.verify(self.archives('site',change))

if __name__=='__main__':unittest.main()

"""Positive and negative controls for tools/refresh_manifest.py.

Synthetic cases use a small temporary source tree and the verifier's own checks.
The checkout case copies this open checkout, edits the copy and runs the real verifier.
"""
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
sys.path.insert(0,str(Path(__file__).resolve().parent))
import assemble
import profile_checks as checks
import refresh_manifest
import verify_source

ROOT=assemble.ROOT

class SyntheticTree(unittest.TestCase):
    """Edit a fragment: the verifier rejects the stale manifest and accepts the refreshed one."""
    FILES={
        'app/a.js':b'alpha\nFROZEN-A\nomega\n',
        'cloud/b.js':b'/*@if:site*/site\n/*@else*/local\n/*@endif*/\nFROZEN-B1\nFROZEN-B2\n',
        'ui/c.html':b'<!--@if:site-->S<!--@else-->L<!--@endif-->\nplain\n',
    }
    def setUp(self):
        self.work=tempfile.TemporaryDirectory();self.addCleanup(self.work.cleanup)
        self.root=Path(self.work.name);self.src=self.root/'src'
        for name,raw in self.FILES.items():
            (self.src/name).parent.mkdir(parents=True,exist_ok=True);(self.src/name).write_bytes(raw)
        (self.src/'profiles').mkdir()
        self.write_profiles(list(self.FILES))
        ranges=[dict(file='app/a.js',start_line=2,end_line=2,sha256=checks.sha(b'FROZEN-A\n')),
                dict(file='cloud/b.js',start_line=4,end_line=5,sha256=checks.sha(b'FROZEN-B1\nFROZEN-B2\n'))]
        manifest=dict(schema='slothtale-open-v1',fragments=[dict(file=n) for n in self.FILES],protected_ranges=ranges,total_lines=0,total_bytes=0)
        (self.src/'manifest.json').write_bytes(refresh_manifest.dump(manifest))
        self.frozen=self.refresh()
        for patch in (mock.patch.object(assemble,'SRC',self.src),
                      mock.patch.object(verify_source,'FROZEN',self.frozen),
                      mock.patch.object(verify_source,'FROZEN_COUNT',len(ranges))):
            patch.start();self.addCleanup(patch.stop)
    def write_profiles(self,names):
        for profile in assemble.PROFILES:
            chosen=[n for n in names if profile=='public' or not n.startswith(('cloud/','sync/'))]
            (self.src/'profiles'/f'{profile}.json').write_bytes(refresh_manifest.dump(dict(fragments=chosen)))
    def refresh(self,*inserts,update=False):
        return refresh_manifest.refresh(self.root,inserts,update,out=io.StringIO())
    def check(self):
        """The same manifest checks the real verifier runs, pointed at the synthetic tree."""
        manifest=json.loads((self.src/'manifest.json').read_text())
        verify_source.verify_fragments(manifest)
        selections={profile:assemble.profile_files(profile,manifest) for profile in assemble.PROFILES}
        return verify_source.verify_protected(manifest,selections)
    def rejected(self,text):
        with self.assertRaisesRegex(ValueError,text):self.check()

    def test_fresh_tree_passes(self):
        self.assertEqual(self.check(),2)
    def test_refresh_without_changes_keeps_every_byte(self):
        before=(self.src/'manifest.json').read_bytes()
        self.assertEqual(self.refresh(),self.frozen)
        self.assertEqual((self.src/'manifest.json').read_bytes(),before)
    def test_edit_fails_until_refreshed(self):
        (self.src/'ui/c.html').write_bytes(self.FILES['ui/c.html']+b'new line\n')
        self.rejected('Manifest mismatch in ui/c.html')
        self.assertEqual(self.refresh(),self.frozen)
        self.assertEqual(self.check(),2)
    def test_edit_above_a_protected_range_moves_its_lines(self):
        (self.src/'app/a.js').write_bytes(b'new line\n'+self.FILES['app/a.js'])
        self.rejected('Manifest mismatch in app/a.js')
        self.assertEqual(self.refresh(),self.frozen)
        row=json.loads((self.src/'manifest.json').read_text())['protected_ranges'][0]
        self.assertEqual((row['start_line'],row['end_line']),(3,3))
        self.assertEqual(self.check(),2)
    def test_changed_protected_bytes_are_refused(self):
        (self.src/'app/a.js').write_bytes(b'alpha\nFROZEN-X\nomega\n')
        before=(self.src/'manifest.json').read_bytes()
        with self.assertRaisesRegex(ValueError,'Protected bytes changed.*app/a.js lines 2-2'):self.refresh()
        self.assertEqual((self.src/'manifest.json').read_bytes(),before)
        self.rejected('Manifest mismatch in app/a.js')
    def test_update_protected_changes_the_signature(self):
        (self.src/'app/a.js').write_bytes(b'alpha\nFROZEN-X\nomega\n')
        value=self.refresh(update=True)
        self.assertNotEqual(value,self.frozen)
        self.rejected('Protected inventory changed')
        with mock.patch.object(verify_source,'FROZEN',value):
            self.assertEqual(self.check(),2)
    def test_insert_registers_a_fragment_in_manifest_and_profiles(self):
        for name in ('app/new.js','sync/new.js'):
            (self.src/name).parent.mkdir(parents=True,exist_ok=True);(self.src/name).write_bytes(b'added\n')
        self.refresh('app/new.js:app/a.js','sync/new.js:cloud/b.js')
        manifest=json.loads((self.src/'manifest.json').read_text())
        self.assertEqual([r['file'] for r in manifest['fragments']],['app/a.js','app/new.js','cloud/b.js','sync/new.js','ui/c.html'])
        self.assertEqual(assemble.profile_files('local',manifest),['app/a.js','app/new.js','ui/c.html'])
        self.assertEqual(len(assemble.profile_files('public',manifest)),5)
        self.assertEqual(self.check(),2)
    def test_bad_input_is_refused(self):
        (self.src/'ui/c.html').write_bytes(b'no newline at the end')
        with self.assertRaisesRegex(ValueError,'must end with a newline: ui/c.html'):self.refresh()
        with self.assertRaisesRegex(ValueError,'Use --insert NEW:AFTER'):self.refresh('app/new.js:missing.js')

    # A refused run leaves the manifest and both profiles as they were.
    def registry(self):
        paths=[self.src/'manifest.json',self.src/'profiles/public.json',self.src/'profiles/local.json']
        return {path.name:path.read_bytes() for path in paths}
    def refused(self,text,*inserts):
        before=self.registry()
        with self.assertRaisesRegex(ValueError,text):self.refresh(*inserts)
        self.assertEqual(self.registry(),before)
        self.assertEqual([p.name for p in self.src.rglob('*.refresh-tmp')],[])
        self.assertEqual(self.check(),2)
    def add(self,name,raw=b'added\n'):
        (self.src/name).parent.mkdir(parents=True,exist_ok=True);(self.src/name).write_bytes(raw)
    def test_insert_of_a_missing_fragment_writes_nothing(self):
        self.refused('Fragment is missing: app/new.js','app/new.js:app/a.js')
    def test_insert_without_final_newline_writes_nothing(self):
        self.add('app/new.js',b'no newline at the end')
        self.refused('must end with a newline: app/new.js','app/new.js:app/a.js')
    def test_insert_with_changed_protected_bytes_writes_nothing(self):
        self.add('app/new.js')
        (self.src/'cloud/b.js').write_bytes(self.FILES['cloud/b.js'].replace(b'FROZEN-B2',b'FROZEN-X2'))
        before=self.registry()
        with self.assertRaisesRegex(ValueError,'Protected bytes changed.*cloud/b.js lines 4-5'):self.refresh('app/new.js:app/a.js')
        self.assertEqual(self.registry(),before)
        self.rejected('Manifest mismatch in cloud/b.js')
    def test_second_insert_with_unknown_anchor_writes_nothing(self):
        self.add('app/new.js');self.add('app/other.js')
        self.refused('Use --insert NEW:AFTER','app/new.js:app/a.js','app/other.js:missing.js')
    def test_second_insert_of_a_missing_fragment_writes_nothing(self):
        self.add('app/new.js')
        self.refused('Fragment is missing: sync/new.js','app/new.js:app/a.js','sync/new.js:cloud/b.js')
    def test_failed_write_restores_all_three_files(self):
        self.add('app/new.js');before=self.registry();real=refresh_manifest.os.replace;calls=[]
        def replace(source,target):
            calls.append(Path(target).name)
            if len(calls)==2:raise OSError('disk full')
            return real(source,target)
        with mock.patch.object(refresh_manifest.os,'replace',replace):
            with self.assertRaisesRegex(OSError,'disk full'):self.refresh('app/new.js:app/a.js')
        self.assertEqual(len(calls),3)
        self.assertEqual(self.registry(),before)
        self.assertEqual([p.name for p in self.src.rglob('*.refresh-tmp')],[])

class CheckoutFlow(unittest.TestCase):
    """The documented flow in a copy of this checkout: edit, refresh, verify."""
    def copy(self):
        work=tempfile.TemporaryDirectory();self.addCleanup(work.cleanup)
        tree=Path(work.name)/'tree'
        ignore=shutil.ignore_patterns('node_modules','.wrangler','__pycache__')
        for name in ('src','tools','site-template','plugins-v026'):shutil.copytree(ROOT/name,tree/name,ignore=ignore)
        (tree/'dev').mkdir();shutil.copyfile(ROOT/'dev/script-sandbox-v0291.js',tree/'dev/script-sandbox-v0291.js')
        shutil.copyfile(ROOT/'dev/test-version.json',tree/'dev/test-version.json')
        return tree
    def run_tool(self,tree,script,*args):
        return subprocess.run([sys.executable,'-B',str(tree/'tools'/script),*args],capture_output=True,text=True,cwd=tree)
    def test_refresh_on_a_clean_checkout_changes_nothing(self):
        tree=self.copy();before=(tree/'src/manifest.json').read_bytes()
        result=self.run_tool(tree,'refresh_manifest.py')
        self.assertEqual(result.returncode,0,result.stderr[-2000:])
        self.assertEqual((tree/'src/manifest.json').read_bytes(),before)
        self.assertEqual(result.stdout.splitlines()[-1],verify_source.FROZEN)
    def test_edit_refresh_verify(self):
        tree=self.copy();manifest=json.loads((tree/'src/manifest.json').read_text())
        frozen={r['file'] for r in manifest['protected_ranges']}
        usable=[r['file'] for r in manifest['fragments'] if r['file'].endswith('.js') and r['file'] not in checks.LOCAL_EXEMPTIONS
                and r['file'].startswith(('app/','ui/'))]
        plain=next(n for n in usable if n not in frozen)
        guarded=next(n for n in usable if n in frozen)
        with (tree/'src'/plain).open('ab') as handle:handle.write(b'// contributor edit\n')
        path=tree/'src'/guarded;path.write_bytes(b'// contributor edit\n'+path.read_bytes())
        stale=self.run_tool(tree,'verify_source.py')
        self.assertNotEqual(stale.returncode,0)
        # The verifier checks protected ranges first; the moved range is the first thing it reports.
        self.assertIn('Protected bytes changed in '+guarded,stale.stderr)
        result=self.run_tool(tree,'refresh_manifest.py')
        self.assertEqual(result.returncode,0,result.stderr[-2000:])
        self.assertIn('  updated '+plain,result.stdout)
        self.assertIn('  protected range moved in '+guarded,result.stdout)
        self.assertEqual(result.stdout.splitlines()[-1],verify_source.FROZEN)
        fresh=self.run_tool(tree,'verify_source.py')
        self.assertEqual(fresh.returncode,0,fresh.stderr[-2000:])
        self.assertIn(f'protected ranges verified: {verify_source.FROZEN_COUNT}\n',fresh.stdout)

if __name__=='__main__':unittest.main()

"""Positive and negative controls for the protected-range checks in verify_source.py.

Synthetic cases use a small temporary source tree. Checkout cases copy this open
checkout to a temporary directory, change the copy and run the real verifier there.
"""
import hashlib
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
import verify_source

ROOT=assemble.ROOT
def sha(data):return hashlib.sha256(data).hexdigest()
def signature(rows):
    return sha(json.dumps([[r['file'],r['sha256']] for r in rows],separators=(',',':')).encode())

class SyntheticRanges(unittest.TestCase):
    """verify_protected() against a three-fragment synthetic tree."""
    FILES={
        'app/a.js':b'alpha\nFROZEN-A\nomega\n',
        'cloud/b.js':b'/*@if:site*/site\n/*@else*/local\n/*@endif*/\nFROZEN-B1\nFROZEN-B2\n',
        'ui/c.html':b'<!--@if:site-->S<!--@else-->L<!--@endif-->\nFROZEN-C\n',
    }
    def setUp(self):
        self.work=tempfile.TemporaryDirectory();self.addCleanup(self.work.cleanup)
        self.src=Path(self.work.name)/'src'
        for name,raw in self.FILES.items():
            (self.src/name).parent.mkdir(parents=True,exist_ok=True);(self.src/name).write_bytes(raw)
        self.rows=[self.row('app/a.js',2,2),self.row('cloud/b.js',4,5),self.row('ui/c.html',2,2)]
        self.manifest=dict(fragments=[dict(file=n) for n in self.FILES],protected_ranges=self.rows)
        self.selections={'public':list(self.FILES),'local':['app/a.js','ui/c.html']}
        for patch in (mock.patch.object(assemble,'SRC',self.src),
                      mock.patch.object(verify_source,'FROZEN',signature(self.rows)),
                      mock.patch.object(verify_source,'FROZEN_COUNT',len(self.rows))):
            patch.start();self.addCleanup(patch.stop)
    def row(self,name,start,end):
        lines=(self.src/name).read_bytes().splitlines(keepends=True)
        return dict(file=name,start_line=start,end_line=end,sha256=sha(b''.join(lines[start-1:end])))
    def run_check(self):
        return verify_source.verify_protected(self.manifest,self.selections)
    def rejected(self,text):
        with self.assertRaisesRegex(ValueError,text):self.run_check()

    def test_normal_tree_covers_every_range(self):
        self.assertEqual(self.run_check(),3)
    def test_site_branch_projection_still_passes(self):
        # cloud/b.js and ui/c.html carry site branches; the frozen lines sit outside them.
        self.assertIn(b'site',assemble.fragment_bytes('cloud/b.js','public'))
        self.assertNotIn(b'S',assemble.fragment_bytes('ui/c.html','local').split(b'\n')[0])
        self.assertEqual(self.run_check(),3)
    def test_legal_line_move_passes(self):
        (self.src/'app/a.js').write_bytes(b'new line\nalpha\nFROZEN-A\nomega\n')
        self.rows[0].update(start_line=3,end_line=3)
        self.assertEqual(self.run_check(),3)
    def test_changed_protected_bytes(self):
        (self.src/'app/a.js').write_bytes(b'alpha\nFROZEN-X\nomega\n')
        self.rejected('Protected bytes changed in app/a.js')
    def test_changed_bytes_with_updated_digest(self):
        (self.src/'app/a.js').write_bytes(b'alpha\nFROZEN-X\nomega\n')
        self.rows[0]['sha256']=sha(b'FROZEN-X\n')
        self.rejected('Protected inventory changed')
    def test_removed_inventory_row(self):
        del self.rows[1]
        self.rejected('Protected inventory changed')
    def test_inventory_size_is_pinned(self):
        del self.rows[1]
        with mock.patch.object(verify_source,'FROZEN',signature(self.rows)):
            self.rejected('Protected inventory size changed')
    def test_file_not_in_manifest(self):
        self.manifest['fragments']=[f for f in self.manifest['fragments'] if f['file']!='cloud/b.js']
        self.selections['public'].remove('cloud/b.js')
        self.rejected('Protected file is not in the manifest: cloud/b.js')
    def test_file_missing_on_disk(self):
        (self.src/'cloud/b.js').unlink()
        self.rejected('Protected file is missing: cloud/b.js')
    def test_no_profile_uses_the_file(self):
        self.selections['public'].remove('cloud/b.js')
        self.rejected('Protected file is not used by any open profile: cloud/b.js')
    def test_coordinates_out_of_range(self):
        for start,end in ((4,6),(0,1),(5,4),(9,9)):
            with self.subTest(start=start,end=end):
                self.rows[1].update(start_line=start,end_line=end)
                self.rejected('Protected coordinates out of range in cloud/b.js')
    def test_protected_bytes_dropped_by_a_profile(self):
        raw=b'/*@if:site*/FROZEN-D\n/*@else*/other\n/*@endif*/\n'
        (self.src/'app/a.js').write_bytes(raw)
        self.rows[0].update(start_line=1,end_line=1,sha256=sha(b'/*@if:site*/FROZEN-D\n'))
        with mock.patch.object(verify_source,'FROZEN',signature(self.rows)):
            self.rejected('Protected bytes are not preserved in the (public|local) build: app/a.js')
    def test_protected_bytes_dropped_by_a_later_profile_only(self):
        # Both profiles select the fragment and only the branch body is frozen: the public build keeps
        # it, the local build does not. The check must go on past the first profile and name local.
        raw=b'/*@if:site*/\nFROZEN-E\n/*@else*/\nother\n/*@endif*/\n'
        (self.src/'app/a.js').write_bytes(raw)
        self.rows[0].update(start_line=2,end_line=2,sha256=sha(b'FROZEN-E\n'))
        self.assertEqual(list(self.selections),['public','local'])
        self.assertTrue(all('app/a.js' in selected for selected in self.selections.values()))
        self.assertIn(b'FROZEN-E\n',assemble.fragment_bytes('app/a.js','public'))
        self.assertNotIn(b'FROZEN-E',assemble.fragment_bytes('app/a.js','local'))
        with mock.patch.object(verify_source,'FROZEN',signature(self.rows)):
            self.rejected(r'^Protected bytes are not preserved in the local build: app/a\.js$')
            # The same tree is accepted once local no longer selects the fragment, so the refusal above is local's.
            self.selections['local'].remove('app/a.js')
            self.assertEqual(self.run_check(),3)

class CheckoutControls(unittest.TestCase):
    """The real verifier, run in modified copies of this checkout."""
    def copy(self):
        work=tempfile.TemporaryDirectory();self.addCleanup(work.cleanup)
        tree=Path(work.name)/'tree'
        ignore=shutil.ignore_patterns('node_modules','.wrangler','__pycache__')
        for name in ('src','tools','site-template','plugins-v026'):shutil.copytree(ROOT/name,tree/name,ignore=ignore)
        (tree/'dev').mkdir();shutil.copyfile(ROOT/'dev/script-sandbox-v0291.js',tree/'dev/script-sandbox-v0291.js')
        shutil.copyfile(ROOT/'dev/test-version.json',tree/'dev/test-version.json')
        return tree
    def verifier(self,tree):
        return subprocess.run([sys.executable,'-B',str(tree/'tools/verify_source.py')],capture_output=True,text=True,cwd=tree)
    def load(self,tree):
        return json.loads((tree/'src/manifest.json').read_text())
    def save(self,tree,manifest):
        """Write the manifest back with fragment rows that match the files on disk."""
        line=1
        for row in manifest['fragments']:
            raw=(tree/'src'/row['file']).read_bytes();count=raw.count(b'\n')
            row.update(start_line=line,end_line=line+count-1,bytes=len(raw),sha256=sha(raw));line+=count
        manifest.update(total_lines=line-1,total_bytes=sum(r['bytes'] for r in manifest['fragments']))
        (tree/'src/manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
    def movable(self,manifest):
        """A protected range that starts below line 1 of an ordinary script fragment."""
        return next(r for r in manifest['protected_ranges'] if r['start_line']>1 and r['file'].endswith('.js')
                    and r['file'] not in checks.LOCAL_EXEMPTIONS and not r['file'].startswith(('sandbox/','vendor/','cloud/','sync/')))
    def rejected(self,tree,text):
        result=self.verifier(tree)
        self.assertNotEqual(result.returncode,0)
        self.assertIn(text,result.stderr)

    def test_checkout_passes_and_counts_every_range(self):
        result=self.verifier(self.copy())
        self.assertEqual(result.returncode,0,result.stderr[-2000:])
        self.assertIn(f'protected ranges verified: {verify_source.FROZEN_COUNT}\n',result.stdout)
        self.assertIn('public ',result.stdout);self.assertIn('local ',result.stdout)
    def test_changed_protected_content(self):
        tree=self.copy();manifest=self.load(tree);row=self.movable(manifest)
        path=tree/'src'/row['file'];lines=path.read_bytes().splitlines(keepends=True)
        lines[row['start_line']-1]=b'//'+lines[row['start_line']-1]
        path.write_bytes(b''.join(lines));self.save(tree,manifest)
        self.rejected(tree,'Protected bytes changed in '+row['file'])
    def test_referenced_file_removed(self):
        tree=self.copy();manifest=self.load(tree);name=self.movable(manifest)['file']
        (tree/'src'/name).unlink()
        manifest['fragments']=[f for f in manifest['fragments'] if f['file']!=name]
        self.save(tree,manifest)
        for profile in assemble.PROFILES:
            path=tree/'src/profiles'/f'{profile}.json';data=json.loads(path.read_text())
            data['fragments']=[n for n in data['fragments'] if n!=name]
            path.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
        self.rejected(tree,'Protected file is not in the manifest: '+name)
    def test_coordinates_past_the_end(self):
        tree=self.copy();manifest=self.load(tree);row=self.movable(manifest)
        size=(tree/'src'/row['file']).read_bytes().count(b'\n')
        row.update(start_line=size+1,end_line=size+1+row['end_line']-row['start_line'])
        self.save(tree,manifest)
        self.rejected(tree,'Protected coordinates out of range in '+row['file'])
    def test_legal_line_move_passes(self):
        tree=self.copy();manifest=self.load(tree);row=self.movable(manifest);name=row['file']
        path=tree/'src'/name;path.write_bytes(b'\n'+path.read_bytes())
        for other in manifest['protected_ranges']:
            if other['file']==name:other['start_line']+=1;other['end_line']+=1
        self.save(tree,manifest)
        result=self.verifier(tree)
        self.assertEqual(result.returncode,0,result.stderr[-2000:])

if __name__=='__main__':unittest.main()

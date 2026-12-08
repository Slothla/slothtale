import tempfile
import unittest
from pathlib import Path
from scan_open import scan

class PrivacyControls(unittest.TestCase):
    def test_controls(self):
        with tempfile.TemporaryDirectory() as work:
            folder=Path(work)/'tree';folder.mkdir()
            rules=Path(work)/'rules';rules.write_text('SYNTHETIC_'+'ALPHA\nSYNTHETIC_'+'BETA\n')
            sample=folder/'fixture.txt'
            sample.write_text('\n'.join([*rules.read_text().splitlines(),'('+ 'GPT'+')','sk-'+'x'*38,'fixture'+'@'+'invalid.invalid']))
            hits=scan(folder,rules)['hits']
            self.assertEqual([(h['line'],h['rule']) for h in hits],[(1,'private-word'),(2,'private-word'),(3,'ai-signature'),(4,'credential'),(5,'email')])
            sample.unlink()
            self.assertEqual(scan(folder,rules)['hits'],[])
            with self.assertRaises(ValueError):scan(folder,Path(work)/'missing')
    def rules_for(self,*lines,name='fixture.txt'):
        with tempfile.TemporaryDirectory() as work:
            folder=Path(work)/'tree';(folder/name).parent.mkdir(parents=True);(folder/name).write_text('\n'.join(lines))
            return [(h['line'],h['rule']) for h in scan(folder,generic=True)['hits']]
    def test_signature_needs_a_whole_word(self):
        accept='accept'+'ance '
        self.assertEqual(self.rules_for(accept+'fixture',accept+'fixtures for Lina',accept+'fix',accept+'fixes:','Claude '+accept.strip()),
                         [(3,'ai-signature'),(4,'ai-signature'),(5,'ai-signature')])
    def test_internal_site_ignores_case(self):
        self.assertEqual(self.rules_for('Sloth-RP'+'-Site','CRUIS'+'TOPIA','slothtale'),[(1,'internal-site'),(2,'internal-site')])
    def test_home_directories(self):
        user='synthetic'+'user'
        self.assertEqual(self.rules_for('/Users/'+user+'/Desktop','/home/'+user,'/Users/runner/work','/home/runner/work','/Users/Shared/x','C:'+'\\Users\\'+user),
                         [(1,'home-unix'),(2,'home-unix'),(6,'home-windows')])
    def test_private_branch_marker_anywhere(self):
        marker='@if:'+'private'
        for name in ('tools/helper.py','README.md','src/app/fragment.js'):
            with self.subTest(name=name):
                self.assertEqual(self.rules_for('/*'+marker+'*/x/*@endif*/','<!--@if:site-->ok<!--@endif-->',name=name),[(1,'private-branch')])
if __name__=='__main__':unittest.main()

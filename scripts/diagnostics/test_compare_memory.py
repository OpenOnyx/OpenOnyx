"""Small correctness checks for process accounting and disposable fixtures."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('compare_memory', Path(__file__).with_name('compare-memory.py'))
memory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(memory)


def process(parent, start, command='app'):
    return {'parent': parent, 'start': start, 'command': command, 'comm': 'app'}


class AccountingTests(unittest.TestCase):
    def test_clipped_windows_cannot_be_used_for_memory_comparisons(self):
        self.assertTrue(memory.window_on_screen({'at': [10, 60], 'size': [950, 700]}))
        self.assertFalse(memory.window_on_screen({'at': [98, 747], 'size': [950, 700]}))
        self.assertFalse(memory.window_on_screen({'at': [-28, 100], 'size': [950, 700]}))
        self.assertFalse(memory.window_on_screen(None))

    def test_descendants_and_reparented_helpers_are_counted_once(self):
        table = {10: process(1, 100), 11: process(10, 101), 12: process(11, 102),
                 13: process(1, 103, 'crashpad --database=/tmp/own/profile'),
                 14: process(1, 104, 'crashpad --database=/tmp/other/profile'),
                 15: process(1, 105)}
        self.assertEqual(memory.select_processes(table, 10, '/tmp/own/', {15: 105}), {10, 11, 12, 13, 15})

    def test_reused_pid_and_probe_companion_are_excluded(self):
        table = {10: process(1, 100), 11: process(1, 900),
                 12: process(1, 102, 'node memory-cdp.mjs /tmp/own/probe.js')}
        self.assertEqual(memory.select_processes(table, 10, '/tmp/own/', {11: 101}), {10})

    def test_fixture_copies_only_markdown_and_normalizes_editor_hash(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, destination = root / 'source', root / 'copy'
            source.mkdir()
            text = '# Note\r\n' + 'Some text.\r\n' * 80
            (source / 'a.md').write_bytes(text.encode())
            (source / 'b.md').write_text('Another paragraph.\n' * 100)
            (source / '.openonyx').mkdir()
            (source / '.openonyx/private.md').write_text('never copy')
            (source / '.openonyx/ai-settings.json').write_text('never copy')
            before = (source / 'a.md').read_bytes()
            result = memory.fixture(source, destination, 2)
            self.assertEqual(result['noteCount'], 2)
            normalized = text.replace('\r\n', '\n')
            self.assertEqual(result['activeFnv1a'], memory.hash_doc(normalized))
            self.assertEqual(result['activeUtf16Length'], len(normalized))
            self.assertEqual((source / 'a.md').read_bytes(), before)
            self.assertEqual((destination / 'a.md').read_bytes(), before)
            self.assertFalse((destination / '.openonyx/ai-settings.json').exists())
            workspace = json.loads((destination / '.openonyx/workspace.json').read_text())
            self.assertEqual(workspace['paneTree']['tabs'][0]['path'], 'a.md')

    def test_hash_uses_javascript_utf16_units(self):
        self.assertEqual(memory.hash_doc('hello'), 0x4f9f2cab)
        # U+1F680 is two JavaScript charCodeAt values, not one Unicode scalar.
        value = 2166136261
        for unit in (0xd83d, 0xde80):
            value = ((value ^ unit) * 16777619) & 0xffffffff
        self.assertEqual(memory.hash_doc('\U0001f680'), value)


if __name__ == '__main__':
    unittest.main()

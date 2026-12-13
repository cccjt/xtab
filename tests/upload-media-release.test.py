"""使用内存 SFTP 执行真实发布函数，验证顺序与失败保护，不连接服务器。"""
from contextlib import contextmanager
import importlib.util
import io
import json
import sys
from pathlib import Path
from types import SimpleNamespace
import unittest

# 单测只执行内存文件操作，不要求测试环境安装部署专用 SSH 依赖。
sys.dont_write_bytecode = True
sys.modules.setdefault('paramiko', SimpleNamespace())
spec = importlib.util.spec_from_file_location('upload', Path(__file__).resolve().parents[1] / 'tools/upload-media-release.py')
upload = importlib.util.module_from_spec(spec)
spec.loader.exec_module(upload)


class MemorySftp:
    """只实现发布函数使用的文件操作并记录最终切换顺序。"""
    def __init__(self):
        self.files = {upload.REMOTE + '/version.json': b'old-marker'}
        self.renamed = []

    @contextmanager
    def open(self, name, mode):
        if mode == 'rb' and name not in self.files:
            raise FileNotFoundError(name)
        stream = io.BytesIO(self.files[name] if mode == 'rb' else b'')
        yield stream
        if mode == 'wb':
            self.files[name] = stream.getvalue()

    def chmod(self, *_args):
        pass

    def chown(self, *_args):
        pass

    def rename(self, source, target):
        if target in self.files:
            raise FileExistsError(target)
        self.posix_rename(source, target)

    def posix_rename(self, source, target):
        self.files[target] = self.files.pop(source)
        self.renamed.append(target)


class PublicationTest(unittest.TestCase):
    """版本来自 assets 的摘要，不来自带格式的 manifest 文件摘要。"""
    def setUp(self):
        assets = [{'path': '/media/a.svg', 'size': 8}]
        self.version = upload.digest(json.dumps(assets, separators=(',', ':')).encode())
        self.manifest = json.dumps({'version': self.version, 'assets': assets}, indent=2).encode()
        self.marker = json.dumps({'version': self.version}).encode()
        self.sftp = MemorySftp()
        self.owner = SimpleNamespace(st_uid=1, st_gid=1)

    def test_publication_order(self):
        checked = []
        def verify(name, data):
            self.assertEqual(self.sftp.files[upload.REMOTE + '/' + name], data)
            if name != 'version.json':
                self.assertEqual(self.sftp.files[upload.REMOTE + '/version.json'], b'old-marker')
            checked.append(name)
        name = upload.publish_metadata(self.sftp, self.owner, self.manifest, self.marker, verify)
        self.assertEqual(name, 'manifest-' + self.version + '.json')
        self.assertNotEqual(name, 'manifest-' + upload.digest(self.manifest) + '.json')
        self.assertEqual(checked, [name, 'manifest.json', 'version.json'])
        self.assertEqual(self.sftp.renamed[-1], upload.REMOTE + '/version.json')

    def test_http_failure_does_not_notify(self):
        def unavailable(_name, _data):
            raise RuntimeError('HTTPS unavailable')
        with self.assertRaises(RuntimeError):
            upload.publish_metadata(self.sftp, self.owner, self.manifest, self.marker, unavailable)
        self.assertEqual(self.sftp.files[upload.REMOTE + '/version.json'], b'old-marker')

    def test_immutable_conflict_rejected(self):
        name = upload.REMOTE + '/manifest-' + self.version + '.json'
        self.sftp.files[name] = b'conflicting history'
        with self.assertRaises(ValueError):
            upload.publish_metadata(self.sftp, self.owner, self.manifest, self.marker, lambda *_args: None)
        self.assertEqual(self.sftp.files[name], b'conflicting history')
        self.assertEqual(self.sftp.files[upload.REMOTE + '/version.json'], b'old-marker')

    def test_mismatched_marker_rejected(self):
        with self.assertRaises(ValueError):
            upload.publish_metadata(self.sftp, self.owner, self.manifest, b'{"version":"wrong"}', lambda *_args: None)
        self.assertEqual(self.sftp.renamed, [])


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(PublicationTest))
    if not result.wasSuccessful():
        raise SystemExit(1)
    print('release_metadata_checks=4')

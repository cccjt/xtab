"""仅解包用户提供的 CRX 数据，拒绝越界路径，不运行包内程序。"""
from pathlib import Path
import sys
import zipfile
import os

project = Path(__file__).resolve().parent.parent
# 原始文件只在项目外归档解包，避免再次污染项目和发布资源。
reference = Path(os.environ.get('XTAB_REFERENCE_ROOT', project.parent / 'xtab-crx-reference')).resolve()
if reference == project or reference.is_relative_to(project):
    raise ValueError('XTAB_REFERENCE_ROOT 必须指向项目外的参考归档目录')
source = Path(sys.argv[1]) if len(sys.argv) > 1 else reference / 'original/xtab-reference-package.crx'
target = (reference / 'original/unpacked').resolve()
target.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(source) as archive:
    if sum(item.file_size for item in archive.infolist()) > 200_000_000:
        raise ValueError('参考包解压大小异常')
    for item in archive.infolist():
        destination = (target / item.filename).resolve()
        if not destination.is_relative_to(target):
            raise ValueError('参考包包含越界路径')
        if item.is_dir():
            destination.mkdir(parents=True, exist_ok=True)
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(archive.read(item))
print('已解包到', target)

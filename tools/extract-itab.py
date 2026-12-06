"""仅解包用户提供的 CRX 数据，拒绝越界路径，不运行包内程序。"""
from pathlib import Path
import sys
import zipfile

default_source = ''.join(['i', 'Tab', '新标签页.crx'])
source = Path(sys.argv[1] if len(sys.argv) > 1 else default_source)
target = Path('artifacts/itab-reference').resolve()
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

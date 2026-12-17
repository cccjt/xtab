"""读取现有扩展 ZIP，按实际压缩条目计算可外置资源的体积；不修改安装包。"""
import hashlib
import json
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def audit(package: Path):
    """分组互斥，节省量包含文件头；不把原文件大小当作 ZIP 节省量。"""
    usage = json.loads((ROOT / 'artifacts/audits/media-usage.json').read_text(encoding='utf-8'))
    unused = {item['path'] for item in usage['records'] if item['status'] == 'unused'}
    groups = {key: [] for key in ['large_images', 'catalog_icons', 'unused_data', 'unused_worker', 'developer_tools', 'keep']}
    with zipfile.ZipFile(package) as archive:
        for item in archive.infolist():
            name = item.filename
            group = 'keep'
            if name.startswith('media/offline/') and Path(name).suffix.lower() in {'.jpg', '.jpeg', '.png'} and item.file_size >= 50 * 1024:
                group = 'large_images'
            elif name.startswith('media/catalog/') and name != 'media/catalog/001.png':
                group = 'catalog_icons'
            elif name.startswith('media/') and name[6:] in unused:
                group = 'unused_worker' if name.endswith('.js') else 'unused_data'
            elif name.startswith('dev/'):
                group = 'developer_tools'
            # 当前打包器使用无额外字段的标准 ZIP，中央目录与本地文件头共 76 字节。
            groups[group].append({'path': name, 'rawBytes': item.file_size, 'compressedBytes': item.compress_size,
                                  'zipEntryBytes': item.compress_size + 76 + 2 * len(name.encode('utf-8'))})
        measured = 22 + sum(item['zipEntryBytes'] for entries in groups.values() for item in entries)
        if measured != package.stat().st_size:
            raise ValueError('ZIP 含额外字段或非当前打包器格式，不能按固定头大小估算')
    summary = {key: {'files': len(entries), 'rawBytes': sum(item['rawBytes'] for item in entries),
                     'zipEntryBytes': sum(item['zipEntryBytes'] for item in entries)} for key, entries in groups.items()}
    remaining = package.stat().st_size
    projections = []
    for group in ['large_images', 'catalog_icons', 'unused_data', 'unused_worker', 'developer_tools']:
        remaining -= summary[group]['zipEntryBytes']
        projections.append({'afterRemoving': group, 'remainingZipBytes': remaining})
    return {'package': package.name, 'sha256': hashlib.sha256(package.read_bytes()).hexdigest(),
            'zipBytes': package.stat().st_size, 'summary': summary, 'projections': projections, 'groups': groups,
            'limitations': '仅估算从当前 ZIP 排除条目的收益；未计新增清单/缓存代码。unused 是静态候选，移除前须验证历史配置兼容。未改变产品或线上服务。'}


if __name__ == '__main__':
    package = Path(sys.argv[1]) if len(sys.argv) > 1 else max((ROOT / 'artifacts/browser').glob('*chromium*.zip'), key=lambda p: p.stat().st_mtime)
    report = audit(package)
    # 审计输出独立于固定发布清单，重新审计不会改变发布范围。
    destination = ROOT / 'artifacts/audits/extension-size-audit.json'
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(json.dumps({key: report[key] for key in ['package', 'zipBytes', 'summary', 'projections']}, ensure_ascii=False))

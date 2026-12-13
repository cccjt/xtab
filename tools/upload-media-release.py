"""通过既有部署凭据上传内容寻址素材；只新增资源，不发布网站或扩展安装包。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import posixpath
import re
import uuid
import urllib.request
import paramiko

ROOT = Path(__file__).resolve().parents[1]
REMOTE = '/datas/springboot/ycwl/ycwlsoft-java/xtab/official/media'
VIRTUAL = '/datas/wwwroot/xtab.ycwlsoft.com/.well-known/xtab-media/v2'


def digest(data):
    """上传与下载使用相同的 SHA-256 校验口径。"""
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--config', required=True, help='既有部署配置路径，内容不打印')
    args = parser.parse_args()
    config = json.loads(Path(args.config).read_text(encoding='utf-8-sig'))
    if config['host'] != 's2.anpaitm.com' or config.get('port', 2222) != 2222:
        raise ValueError('配置目标与已确认部署服务器不一致')
    directory = ROOT / 'artifacts/media-release'
    manifest_bytes = (directory / 'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)
    if manifest['base'] != 'https://xtab.ycwlsoft.com/.well-known/xtab-media/v2/':
        raise ValueError('资源基址无效')
    files = {}
    for item in manifest['assets']:
        name = item['url']
        if not re.fullmatch(r'(?:[a-z][a-z0-9-]*/)+[a-f0-9]{64}\.(jpg|jpeg|png|svg|webp|ico|mp3)', name):
            raise ValueError('资源文件名无效')
        data = (directory / name).read_bytes()
        if len(data) != item['size'] or digest(data) != item['sha256']:
            raise ValueError('本地素材与清单不一致')
        files[name] = data
    manifest_name = 'manifest-' + digest(manifest_bytes) + '.json'
    files[manifest_name] = manifest_bytes
    ssh = paramiko.SSHClient()
    ssh.load_system_host_keys()
    ssh.load_host_keys(str(Path.home() / '.ssh/known_hosts'))
    ssh.connect(config['host'], port=config.get('port', 2222), username=config.get('user') or config.get('username'),
                password=config.get('password'), key_filename=config.get('private_key_path') or None,
                allow_agent=False, look_for_keys=False, timeout=15)
    try:
        with ssh.open_sftp() as sftp:
            # 逐层检查实际路径，拒绝通过符号链接写出已确认的站点目录。
            current = '/datas/springboot/ycwl/ycwlsoft-java/xtab/official'
            if sftp.normalize(current) != current:
                raise ValueError('站点根目录解析结果不同，停止上传')
            owner = sftp.stat(current)
            for part in ['media']:
                current = posixpath.join(current, part)
                try:
                    sftp.stat(current)
                except FileNotFoundError:
                    sftp.mkdir(current)
                if sftp.normalize(current) != current:
                    raise ValueError('资源目录不能是符号链接')
                sftp.chown(current, owner.st_uid, owner.st_gid)
            # 分类沿用源素材目录，后端可以按文件夹读取，拒绝穿越与目录符号链接。
            for name in sorted(files):
                current = REMOTE
                for part in name.split('/')[:-1]:
                    current = posixpath.join(current, part)
                    try:
                        sftp.stat(current)
                    except FileNotFoundError:
                        sftp.mkdir(current)
                        sftp.chown(current, owner.st_uid, owner.st_gid)
                    if sftp.normalize(current) != current:
                        raise ValueError('分类目录不能是符号链接')
            for index, (name, data) in enumerate(files.items(), 1):
                target = posixpath.join(REMOTE, name)
                try:
                    with sftp.open(target, 'rb') as f:
                        existing = f.read()
                    if digest(existing) != digest(data):
                        raise ValueError('同名内容地址已有不同内容，拒绝覆盖')
                except FileNotFoundError:
                    temporary = target + '.part-' + uuid.uuid4().hex
                    with sftp.open(temporary, 'wb') as f:
                        f.write(data)
                    with sftp.open(temporary, 'rb') as f:
                        if digest(f.read()) != digest(data):
                            raise ValueError('服务端临时文件摘要不符')
                    sftp.rename(temporary, target)
                    sftp.chmod(target, 0o644)
                    sftp.chown(target, owner.st_uid, owner.st_gid)
                if index % 25 == 0 or index == len(files):
                    print(f'uploaded_verified={index}/{len(files)}', flush=True)
            # 发布索引是同目录原子替换；内容哈希历史清单同时保留。
            index_temp = REMOTE + '/manifest.json.part-' + uuid.uuid4().hex
            with sftp.open(index_temp, 'wb') as f:
                f.write(manifest_bytes)
            sftp.chmod(index_temp, 0o644)
            sftp.chown(index_temp, owner.st_uid, owner.st_gid)
            sftp.posix_rename(index_temp, REMOTE + '/manifest.json')
            # 仅把受保护的静态子目录映射到官方公开素材目录，不暴露其他官方文件。
            current = '/datas/wwwroot/xtab.ycwlsoft.com'
            if sftp.normalize(current) != current:
                raise ValueError('静态站根目录解析结果不同')
            for part in ['.well-known', 'xtab-media']:
                current = posixpath.join(current, part)
                try:
                    sftp.stat(current)
                except FileNotFoundError:
                    sftp.mkdir(current)
                if sftp.normalize(current) != current:
                    raise ValueError('虚拟目录的父目录不能是符号链接')
            try:
                sftp.lstat(VIRTUAL)
                if sftp.normalize(VIRTUAL) != REMOTE:
                    raise ValueError('虚拟目录已有其他目标，拒绝覆盖')
            except FileNotFoundError:
                sftp.symlink(REMOTE, VIRTUAL)
    finally:
        ssh.close()

    def verify(item):
        """从用户实际使用的 HTTPS 入口复查，不能仅依赖 SFTP 成功。"""
        with urllib.request.urlopen(manifest['base'] + item['url'], timeout=30) as response:
            data = response.read(item['size'] + 1)
            mime = response.headers.get_content_type()
        accepted = {item['type']}
        if item['type'] == 'image/x-icon':
            accepted.add('image/vnd.microsoft.icon')
        if len(data) != item['size'] or digest(data) != item['sha256'] or mime not in accepted:
            raise ValueError('HTTPS 内容/类型校验失败：' + item['path'] + ' ' + mime)
        return {'path': item['path'], 'url': manifest['base'] + item['url'], 'size': len(data), 'sha256': item['sha256'], 'type': mime}

    with ThreadPoolExecutor(max_workers=6) as pool:
        checked = list(pool.map(verify, manifest['assets']))
    receipt = {'base': manifest['base'], 'directory': REMOTE, 'virtualDirectory': VIRTUAL, 'manifest': manifest_name, 'verified': checked}
    (directory / 'upload-verified.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(f'https_verified={len(checked)}', flush=True)


if __name__ == '__main__':
    main()

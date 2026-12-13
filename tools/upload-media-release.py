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


def write_verified(sftp, target, data, owner, replace=False):
    """临时文件回读校验后原子落盘；历史版本只允许内容一致的重复发布。"""
    if not replace:
        try:
            with sftp.open(target, 'rb') as source:
                if source.read() != data:
                    raise ValueError('同名内容地址已有不同内容，拒绝覆盖')
            return
        except FileNotFoundError:
            pass
    temporary = target + '.part-' + uuid.uuid4().hex
    with sftp.open(temporary, 'wb') as output:
        output.write(data)
    with sftp.open(temporary, 'rb') as source:
        if source.read() != data:
            raise ValueError('服务端临时文件摘要不符')
    sftp.chmod(temporary, 0o644)
    sftp.chown(temporary, owner.st_uid, owner.st_gid)
    if replace:
        sftp.posix_rename(temporary, target)
    else:
        sftp.rename(temporary, target)
    with sftp.open(target, 'rb') as source:
        if source.read() != data:
            raise ValueError('服务端最终文件校验不符')


def verify_json(base, name, expected):
    """通过公开 HTTPS 入口核验发布索引与通知标记，不以 SFTP 成功代替可访问性。"""
    request = urllib.request.Request(base + name, headers={'Cache-Control': 'no-cache'})
    with urllib.request.urlopen(request, timeout=30) as response:
        actual = response.read(len(expected) + 1)
        mime = response.headers.get_content_type()
    if actual != expected or mime != 'application/json':
        raise ValueError('HTTPS 发布元数据校验失败：' + name)


def publish_metadata(sftp, owner, manifest_bytes, version_bytes, verify):
    """素材验证完成后发布不可变版本索引；最后切换通知文件，防止客户端看到未就绪版本。"""
    manifest = json.loads(manifest_bytes)
    version = manifest.get('version', '')
    expected = digest(json.dumps(manifest['assets'], ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
    if not re.fullmatch(r'[a-f0-9]{64}', version) or version != expected or json.loads(version_bytes) != {'version': version}:
        raise ValueError('素材版本或通知标记与清单不一致')
    name = 'manifest-' + version + '.json'
    write_verified(sftp, REMOTE + '/' + name, manifest_bytes, owner)
    verify(name, manifest_bytes)
    write_verified(sftp, REMOTE + '/manifest.json', manifest_bytes, owner, replace=True)
    verify('manifest.json', manifest_bytes)
    write_verified(sftp, REMOTE + '/version.json', version_bytes, owner, replace=True)
    verify('version.json', version_bytes)
    return name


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
    version_bytes = (directory / 'version.json').read_bytes()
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
                write_verified(sftp, posixpath.join(REMOTE, name), data, owner)
                if index % 25 == 0 or index == len(files):
                    print(f'uploaded_verified={index}/{len(files)}', flush=True)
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
            # 发布通知之前完成实际素材的 HTTPS 核验；失败时原通知保持不变。
            with ThreadPoolExecutor(max_workers=6) as pool:
                checked = list(pool.map(verify, manifest['assets']))
            manifest_name = publish_metadata(
                sftp, owner, manifest_bytes, version_bytes,
                lambda name, data: verify_json(manifest['base'], name, data),
            )
    finally:
        ssh.close()

    receipt = {'base': manifest['base'], 'directory': REMOTE, 'virtualDirectory': VIRTUAL, 'manifest': manifest_name, 'version': manifest['version'], 'versionMarker': 'version.json', 'metadataVerified': True, 'verified': checked}
    (directory / 'upload-verified.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(f'https_verified={len(checked)}', flush=True)


if __name__ == '__main__':
    main()

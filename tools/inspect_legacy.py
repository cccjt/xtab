"""只读核实唯一生产库中的旧 xTab 残留，不输出连接密码或业务数据。"""
from pathlib import Path
from urllib.parse import urlparse
import re,json,pymysql

# 仅提取 datasource 层固定字段，避免误读 Redis 的同名密码。
config=Path('../ycwlsoft-java/server/src/main/resources/application-prod.yaml').read_text('utf-8')
section=re.search(r'^  datasource:\s*\n((?:    .*\n|\s*\n)+)',config,re.M).group(1)
fields={m.group(1):m.group(2).strip().strip('\"\'') for m in re.finditer(r'^    (url|username|password):\s*(.+)$',section,re.M)}
url=urlparse(fields['url'].removeprefix('jdbc:'))
connection=pymysql.connect(host=url.hostname,port=url.port or 3306,user=fields['username'],password=fields['password'],database=url.path.lstrip('/'),connect_timeout=8,read_timeout=10,charset='utf8mb4',autocommit=False)
try:
 with connection.cursor() as cur:
  cur.execute('SET TRANSACTION READ ONLY')
  cur.execute('START TRANSACTION')
  cur.execute("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND (TABLE_NAME LIKE %s OR TABLE_NAME LIKE %s)",('%xtab%','%newtab%'))
  names=[row[0] for row in cur.fetchall()]
  print(json.dumps({'database':url.path.lstrip('/'),'legacyCandidates':names},ensure_ascii=False))
  for name in names:
   if not re.fullmatch(r'[A-Za-z0-9_]+',name): raise ValueError('异常表名')
   cur.execute('SELECT COUNT(*) FROM `'+name+'`')
   count=cur.fetchone()[0]
   cur.execute('SELECT TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND (TABLE_NAME=%s OR REFERENCED_TABLE_NAME=%s) AND REFERENCED_TABLE_NAME IS NOT NULL',(name,name))
   print(json.dumps({'table':name,'rows':count,'foreignKeys':cur.fetchall()},ensure_ascii=False))
finally:
 connection.rollback()
 connection.close()

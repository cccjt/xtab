import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 只补丁当前拖动资源，避免开发期间重新复制整套原包。 */
export async function patchGridDrag(target = referencePath('public/xtab')) {
  const file = path.join(target, 'chunks/draggable-BlkQp43N.js')
  let code = await fs.readFile(file, 'utf8')
  if (!code.includes('this.dropInstance=')) {
    // 放置检测以分组容器为单位；图标合并继续由原来的命中与停留状态机判断。
    const before = 'this.instance.dropzone({',
      after =
        'this.dropInstance=Zt(this.conf.root,{styleCursor:!1}),this.dropInstance.id=this.instance.id,this.dropInstance.layoutMode=this.conf.layout,this.dropInstance.dropzone({'
    if (!code.includes(before)) throw Error('拖动放置区补丁锚点缺失')
    code = code.replace(before, after)
    code = code.replace(
      'this.instance.unset(),delete ln.interactions',
      'this.instance.unset(),this.dropInstance.unset(),delete ln.interactions',
    )
  }
  // 同步放置实例状态；桌面放置范围包含滚动容器的空白部分，排序根节点仍为网格。
  code = code.replace('this.dropInstance=Zt(this.conf.root,', 'this.dropInstance=Zt(this.conf.dropRoot||this.conf.root,')
  code = code.replace('n&&this.conf.root.contains(n)', 'n&&(this.conf.dropRoot||this.conf.root).contains(n)')
  code = code.replace(
    'this.conf.layout=t,this.instance.layoutMode=t}',
    'this.conf.layout=t,this.instance.layoutMode=t,this.dropInstance.layoutMode=t}',
  )
  code = code.replace('this.instance.id=t,ln.interactions', 'this.instance.id=t,this.dropInstance.id=t,ln.interactions')
  // 浮层手柄使用同一交互引擎，将移动手势交给原组件网格。
  code = code.replace('ln as gridDraggableState};', 'ln as gridDraggableState,Zt as widgetInteract};')
  // 已有文件夹中央直接接收；边缘继续排序，普通图标间仍保留停留合并。
  const intentBefore = 'return ln.dragIntent=h,{action:f,nx:l,ny:c,zone:u}'
  const intentAfter =
    'const xtabFolderBody=this.conf.isFolder?.(t.belowId)&&u==="body"&&!a;return xtabFolderBody&&(h.mode="merge"),ln.dragIntent=h,{action:xtabFolderBody?(p?"keepMerge":"startMerge"):f,nx:l,ny:c,zone:u}'
  if (!code.includes('const xtabFolderBody=')) {
    if (!code.includes(intentBefore)) throw Error('拖入文件夹意图补丁锚点缺失')
    code = code.replace(intentBefore, intentAfter)
  }
  await fs.writeFile(file, code)
  const mainFile = path.join(target, 'chunks/main-Cup55hnY.js')
  let main = await fs.readFile(mainFile, 'utf8')
  main = main.replace(
    'root:r.value.$el,scrollContainer:s.value,selector:',
    'root:r.value.$el,dropRoot:s.value,scrollContainer:s.value,selector:',
  )
  main = main.replace('canFolder:Kn,canDrop:', 'canFolder:Kn,isFolder:e=>u(e)?.type==="folder",canDrop:')
  // 文件夹接收任意独立尺寸图标与组件，禁止自身、嵌套文件夹和系统入口。
  const folderBefore = 'function Kn(e,n){var o,t;const i=u(n),a=u(e);'
  const folderAfter =
    folderBefore +
    'if(i?.type==="folder")return !!a&&a.id!==i.id&&["icon","text","component"].includes(a.type)&&!Bn(a)&&!(i.children||[]).some(item=>item.id===a.id);'
  if (!main.includes('if(i?.type==="folder")')) {
    if (!main.includes(folderBefore)) throw Error('文件夹接收条件补丁锚点缺失')
    main = main.replace(folderBefore, folderAfter)
  }
  await fs.writeFile(mainFile, main)
  // 成功拖出后立即收起文件夹，清除旧关闭计时，避免迟到回调影响后续操作。
  const folderFile = path.join(target, 'chunks/IconFolderDialog-rauPB0f1.js')
  let folder = await fs.readFile(folderFile, 'utf8')
  folder = folder.replace(
    'L.dragging=!1,V(e)}',
    'clearTimeout(K),L.dragging=!1,V(e),e.toDraggableId&&e.toDraggableId!=="folder"&&B("update:modelValue",!1)}',
  )
  await fs.writeFile(folderFile, folder)
  const storageFile = path.join(target, 'chunks/globStorageState-Ci2MglOw.js')
  let storage = await fs.readFile(storageFile, 'utf8')
  const start = storage.indexOf('/** 网格 FLIP') >= 0 ? storage.indexOf('/** 网格 FLIP') : storage.indexOf('class O{'),
    end = storage.indexOf('function _(', start)
  if (start < 0 || end < 0) throw Error('网格动画补丁锚点缺失')
  const animator = (await fs.readFile('native/grid-animator.js', 'utf8')).replace('export class GridAnimator', 'class O')
  storage = storage.slice(0, start) + animator + '\n' + storage.slice(end)
  await fs.writeFile(storageFile, storage)
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-grid-drag.mjs')) await patchGridDrag()

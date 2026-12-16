import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import ts from 'typescript'
import { parse } from 'vue/compiler-sfc'

/** 沿真实静态导入图检查首屏依赖，不把类型、源码字符串和按需导入当成启动执行模块。 */
function eagerModules(entry: string): Set<string> {
  const visited = new Set<string>()
  const walk = (file: string) => {
    const relative = path.relative(process.cwd(), file).replaceAll('\\', '/')
    if (visited.has(relative)) return
    visited.add(relative)
    let source = readFileSync(file, 'utf8')
    if (file.endsWith('.vue')) {
      const { descriptor } = parse(source)
      source = (descriptor.script?.content || '') + '\n' + (descriptor.scriptSetup?.content || '')
    }
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
    for (const statement of ast.statements) {
      if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))) continue
      if (ts.isExportDeclaration(statement) && statement.isTypeOnly) continue
      if (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly) continue
      const specifier = statement.moduleSpecifier
      if (!specifier || !ts.isStringLiteral(specifier)) continue
      const name = specifier.text
      if (!name.startsWith('.') || name.includes('?')) continue
      const base = path.resolve(path.dirname(file), name)
      const target = [base, base + '.ts', base + '.js', base + '.vue'].find(
        (candidate) => /\.(ts|js|vue)$/.test(candidate) && existsSync(candidate),
      )
      if (target) walk(target)
    }
  }
  walk(path.resolve(entry))
  return visited
}

it('首屏保持真实桌面和组件宿主，设置/编辑器/选壁纸/历史在用户打开后才加载', () => {
  const modules = eagerModules('src/main.ts')
  expect(modules).toContain('src/desktop/DesktopShell.vue')
  expect(modules).toContain('native/script-widget.js')
  for (const file of [
    'src/desktop/DesktopAddDialog.vue',
    'src/desktop/DesktopSettings.vue',
    'src/desktop/DesktopWallpaperPicker.vue',
    'src/desktop/DesktopLocalSearch.vue',
    'src/components/AccountPanel.vue',
    'src/components/HistoryPanel.vue',
  ]) {
    expect(modules, file + ' 不应阻塞首屏').not.toContain(file)
  }
})

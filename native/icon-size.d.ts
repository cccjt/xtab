/** 原版尺寸工具供自有桌面使用的类型接口，运行实现仍共用 icon-size.js。 */
export function folderDialogLayout(size: string, grid: { size: number; x: number; y: number }, width: number): {
  gridColumn: string
  gridRow: string
  width: string
  height: string
}

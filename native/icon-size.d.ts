/** 原版尺寸工具供自有桌面使用的类型接口，运行实现仍共用 icon-size.js。 */
export function folderDialogLayout(size: string, grid: { size: number; x: number; y: number }, width: number): {
  gridColumn: string
  gridRow: string
  width: string
  height: string
}
export function singleRowMetrics(options: { columns: number; width: number; size: number; gapX: number; gapY: number; radius: number; min?: number }): { column: number; radius: number; size: number; x: number; y: number; width: string; gridTemplateColumns: string; gridAutoRows: string } | null

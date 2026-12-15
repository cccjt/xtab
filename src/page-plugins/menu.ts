/** 组件声明设置控件，宿主仅渲染文本选项或有范围的数字输入。 */
export type MenuControl =
  | { type: 'select'; value: string; options: Array<{ value: string; label: string }> }
  | { type: 'number'; value: number; min: number; max: number; step?: number; unit?: string }

export interface GridCell {
  id: string
  x: number
  y: number
  w: number
  h: number
  /** 固定占位不能参与拖动或碰撞推移。 */
  fixed?: boolean
}
export class GridStore {
  constructor(columns: number)
  add(item: GridCell): GridCell
  get(id: string): GridCell | undefined
  getAll(): GridCell[]
  getArea(): { x: number; y: number }
  clone(): GridStore
  move(id: string, x: number, y: number): GridCell[]
  isEmptyRect(x: number, y: number, w: number, h: number): boolean
  findFitPosition(w: number, h: number): { x: number; y: number }
}

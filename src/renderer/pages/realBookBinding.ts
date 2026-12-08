export type PaperSide = 'left' | 'right'
export type SideSign = 1 | -1

/** 世界 X 与书模 X 之间的反射，同一变换可用于侧别和横向速度。 */
export function bindingSign(rightBound: boolean): SideSign {
  return rightBound ? -1 : 1
}

/** 逻辑槽与物理侧的互换；反射是自己的逆变换。 */
export function paperSide(side: PaperSide, rightBound: boolean): PaperSide {
  return !rightBound ? side : side === 'left' ? 'right' : 'left'
}

/** 外口所触发的逻辑翻页方向，+1 始终是读下一页。 */
export function pageTurnFromSide(side: PaperSide, rightBound: boolean): SideSign {
  return paperSide(side, rightBound) === 'right' ? 1 : -1
}

/** 标注的共享类型：本地书签/划线与网页阅读模式标注。 */

/**
 * 书签 / 划线笔记。坐标以「规范化正文」为准：
 * 章节正文按空行切段、丢弃空段后用 '\n\n' 连接的文本。
 */
export interface Annotation {
  id: string
  bookId: string
  chapterId: string
  kind: 'highlight' | 'bookmark'
  start: number
  end: number
  /** 原文片段，用于漂移校正；书签为空串 */
  excerpt: string
  note?: string
  /**
   * 备注出处：AI 生成（解释/本章笔记）标 'ai'，读者自己写的标 'user'。
   * 缺省视为 'user'，旧数据不需要迁移。界面据此区分「AI 建议」和「我的话」，
   * 也让 AI 知道这段关注点是读者本人的判断还是模型自己的上一轮输出。
   */
  noteSource?: AnnotationNoteSource
  /** `#tag` 标签：去 `#` 后的小写词，按书聚类笔记用；缺省不参与任何分组。 */
  tags?: string[]
  /** 划线颜色；缺省黄色。书签不渲染底色，可以不存。 */
  color?: AnnotationColor
  createdAt: string
  /** 最后一次修改时间（改备注/标签/颜色/坐标时更新）；旧数据缺省时按 createdAt 比较。 */
  updatedAt?: string
}

export type AnnotationNoteSource = 'user' | 'ai'

/**
 * 划线颜色：白名单枚举而非任意 CSS 值，四套阅读主题下都能保证正文可读。
 * 缺省按 `yellow`，即引入该字段之前的观感。
 */
export type AnnotationColor = 'yellow' | 'green' | 'blue' | 'red' | 'purple'

export interface AnnotationUpdate {
  note?: string
  /** 备注出处，只在与 note 一起提交时生效；note 被清空时该字段自动删除 */
  noteSource?: AnnotationNoteSource
  /** 漂移校正后的新坐标（成对提供才生效） */
  start?: number
  end?: number
  /** 标签全量替换；传空数组即清空标签。 */
  tags?: string[]
  /** 划线颜色；非法值丢弃，不覆盖旧值。 */
  color?: AnnotationColor
}

/**
 * 网页阅读模式的标注：与本地阅读器的 `Annotation` 平行，但归属键是**规范化章节地址**。
 *
 * 网页阅读模式没有书库条目、也没有章节 id，所以不能挂 `bookId`/`chapterId`；
 * 它沿用 `browse-state.json` 按 URL 存阅读位置的先例，坐标空间与本地一致
 * （规范化正文：按空行切段、丢空段后以 '\n\n' 连接）。
 */
export interface WebAnnotation {
  id: string
  /** 规范化后的章节地址（canonicalizeUrl）；非法地址不接受 */
  url: string
  kind: 'highlight' | 'bookmark'
  start: number
  end: number
  /** 原文片段，用于漂移校正；书签为空串 */
  excerpt: string
  note?: string
  noteSource?: AnnotationNoteSource
  createdAt: string
  /** 最后一次修改时间；旧数据缺省时按 createdAt 比较。 */
  updatedAt?: string
}

export interface WebAnnotationUpdate {
  note?: string
  noteSource?: AnnotationNoteSource
  start?: number
  end?: number
  /** 丢失划线归位时的新摘录：必须与 start/end 一起给，否则正文按旧摘录对不上会再判为丢失。 */
  excerpt?: string
}

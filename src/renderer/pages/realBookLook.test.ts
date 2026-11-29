// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_REALBOOK_LOOK,
  REALBOOK_SHOW_THROUGH_OPTIONS,
  readRealBookLook,
  writeRealBookLook,
} from './realBookLook'

const KEY = 'spore:reader-realbook-look:v1'

describe('realBookLook（桌面/衬纸/透墨本机偏好）', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('无存储时回退默认：透墨 0.05（淡）', () => {
    expect(readRealBookLook()).toEqual(DEFAULT_REALBOOK_LOOK)
    expect(DEFAULT_REALBOOK_LOOK.showThrough).toBe(0.05)
  })

  it('读写往返保留透墨档位', () => {
    writeRealBookLook({ ...DEFAULT_REALBOOK_LOOK, showThrough: 0 })
    expect(readRealBookLook().showThrough).toBe(0)
    writeRealBookLook({ ...DEFAULT_REALBOOK_LOOK, showThrough: 0.16 })
    expect(readRealBookLook().showThrough).toBe(0.16)
  })

  it('历史脏数据：缺透墨字段或非法值都回退默认，超界钳制', () => {
    localStorage.setItem(KEY, JSON.stringify({ desk: 'walnut', endpaper: 'ivory' }))
    expect(readRealBookLook().showThrough).toBe(0.05)
    localStorage.setItem(KEY, JSON.stringify({ showThrough: 'strong' }))
    expect(readRealBookLook().showThrough).toBe(0.05)
    localStorage.setItem(KEY, JSON.stringify({ showThrough: 42 }))
    expect(readRealBookLook().showThrough).toBe(1)
    localStorage.setItem(KEY, JSON.stringify({ showThrough: -3 }))
    expect(readRealBookLook().showThrough).toBe(0)
  })

  it('透墨档位是 关/淡/强 三档，默认落在「淡」', () => {
    expect(REALBOOK_SHOW_THROUGH_OPTIONS.map((o) => o.value)).toEqual([0, 0.05, 0.16])
    expect(REALBOOK_SHOW_THROUGH_OPTIONS.find((o) => o.value === DEFAULT_REALBOOK_LOOK.showThrough)?.label).toBe('淡')
  })
})

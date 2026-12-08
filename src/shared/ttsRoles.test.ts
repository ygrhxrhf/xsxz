import { describe, expect, it } from 'vitest'
import {
  formatRoleVoicesText,
  parseRoleVoicesText,
  parseTtsRoleAssignments,
  TTS_ROLE_NARRATOR,
  voiceForSpeaker,
} from './ttsRoles'

describe('parseTtsRoleAssignments', () => {
  it('接收 {roles:[...]} 与裸数组两种形态，按段落下标排序去重', () => {
    const wrapped = parseTtsRoleAssignments({
      roles: [
        { paragraphIndex: 3, speaker: '林月如' },
        { paragraphIndex: 1, speaker: '旁白' },
        { paragraphIndex: 3, speaker: '张小凡' },
      ],
    }, 5)
    expect(wrapped).toEqual([
      { paragraphIndex: 1, speaker: '旁白' },
      { paragraphIndex: 3, speaker: '张小凡' },
    ])
    expect(parseTtsRoleAssignments([{ paragraphIndex: 0, speaker: '师父' }], 1)).toEqual([
      { paragraphIndex: 0, speaker: '师父' },
    ])
  })

  it('越界下标、空名字、超长名字、非对象条目整条丢弃', () => {
    const roles = parseTtsRoleAssignments({
      roles: [
        { paragraphIndex: -1, speaker: '甲' },
        { paragraphIndex: 9, speaker: '乙' },
        { paragraphIndex: 0, speaker: '' },
        { paragraphIndex: 1, speaker: '   ' },
        { paragraphIndex: 2, speaker: '名'.repeat(13) },
        { paragraphIndex: '3', speaker: '丙' },
        'nope',
        { paragraphIndex: 4, speaker: '丁' },
      ],
    }, 5)
    expect(roles).toEqual([{ paragraphIndex: 4, speaker: '丁' }])
  })

  it('去掉包裹的引号与书名号，模型常见的「」= 也算不上名字', () => {
    expect(parseTtsRoleAssignments([{ paragraphIndex: 0, speaker: '「林月如」' }], 1)).toEqual([
      { paragraphIndex: 0, speaker: '林月如' },
    ])
  })

  it('输入不是对象时返回空表，不抛异常', () => {
    expect(parseTtsRoleAssignments(null, 3)).toEqual([])
    expect(parseTtsRoleAssignments('旁白', 3)).toEqual([])
    expect(parseTtsRoleAssignments({ roles: 'x' }, 3)).toEqual([])
  })
})

describe('voiceForSpeaker', () => {
  it('旁白与未配置的角色都回落到旁白音色', () => {
    expect(voiceForSpeaker(TTS_ROLE_NARRATOR, { 林月如: 'verse' }, 'alloy')).toBe('alloy')
    expect(voiceForSpeaker('无名', { 林月如: 'verse' }, 'alloy')).toBe('alloy')
    expect(voiceForSpeaker(undefined, {}, 'alloy')).toBe('alloy')
  })

  it('配了音色的角色用自己的音色，空值仍回落', () => {
    expect(voiceForSpeaker('林月如', { 林月如: 'verse' }, 'alloy')).toBe('verse')
    expect(voiceForSpeaker('林月如', { 林月如: '   ' }, 'alloy')).toBe('alloy')
  })

  it('constructor / toString 这类继承属性名不抛错，回落到旁白音色', () => {
    expect(voiceForSpeaker('constructor', { 林月如: 'verse' }, 'alloy')).toBe('alloy')
    expect(voiceForSpeaker('toString', {}, 'alloy')).toBe('alloy')
    expect(voiceForSpeaker('hasOwnProperty', undefined, 'alloy')).toBe('alloy')
  })
})

describe('parseRoleVoicesText / formatRoleVoicesText', () => {
  it('逐行解析「角色=音色」，跳过空行、注释与坏行', () => {
    const parsed = parseRoleVoicesText([
      '# 角色音色',
      '林月如=verse',
      '',
      '张小凡 = nova ',
      '没有等号',
      '=onlyvoice',
      '只有名字=',
    ].join('\n'))
    expect(parsed).toEqual({ 林月如: 'verse', 张小凡: 'nova' })
  })

  it('导出文本可按同样格式回读（往返稳定）', () => {
    const map = { 林月如: 'verse', 旁白: 'alloy' }
    const text = formatRoleVoicesText(map)
    // 排序用中文 locale，顺序随环境略有差异：只锁内容集合与往返一致。
    expect(new Set(text.split('\n'))).toEqual(new Set(['旁白=alloy', '林月如=verse']))
    expect(parseRoleVoicesText(text)).toEqual(map)
    expect(formatRoleVoicesText(undefined)).toBe('')
  })
})

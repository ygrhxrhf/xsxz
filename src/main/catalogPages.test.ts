import { describe, expect, it, vi } from 'vitest'
import { collectCatalogWithPages } from './catalogPages'

const url = 'https://example.com/book/65/'
function page(chapters: number[], links: number[]) {
  return (
    '<dl>' +
    chapters.map((n) => '<dd><a href="' + n + '.html">第' + n + '章</a></dd>').join('') +
    '</dl>' +
    links.map((n) => '<a href="?page=' + n + '">' + n + '</a>').join('')
  )
}

describe('跨页目录', () => {
  it('先发现的尾页按页码落位，剔除页码按钮和跨页重复链接', async () => {
    const load = vi.fn(async (href: string) => {
      const n = Number(new URL(href).searchParams.get('page'))
      return page([n, n + 1], n === 2 ? [3] : [])
    })
    const rows = await collectCatalogWithPages(page([1, 2], [2, 4]), url, undefined, load)
    expect(rows.map((row) => row.title)).toEqual([1, 2, 3, 4, 5].map((n) => '第' + n + '章'))
    expect(load).toHaveBeenCalledTimes(3)
  })
  it('页数过多时不把半本书报为完整目录', async () => {
    const load = vi.fn(async () => '')
    await expect(
      collectCatalogWithPages(
        page(
          [1, 2],
          Array.from({ length: 51 }, (_, i) => i + 2),
        ),
        url,
        undefined,
        load,
      ),
    ).rejects.toThrow('50 页')
    expect(load).not.toHaveBeenCalled()
  })
})

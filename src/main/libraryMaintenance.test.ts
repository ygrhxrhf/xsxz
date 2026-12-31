import { describe, expect, it } from 'vitest'
import {
  beginLibraryRestore,
  isBookMutationInProgress,
  isLibraryRestoring,
  runAsBookMutation,
  runAsLibraryRestore,
  tryBeginBookMutation,
  withBookMutationClaim,
  isLibraryPathSwitching,
  withLibraryPathSwitch,
  withLibraryWrite,
} from './libraryMaintenance'

describe('library restore gate', () => {
  it('waits for an in-flight write and blocks new writes until restore ends', async () => {
    let finish!: () => void
    const writing = withLibraryWrite(() => new Promise<void>((resolve) => { finish = resolve }))
    expect(beginLibraryRestore).toThrow('书库正在写入')
    finish()
    await writing

    const release = beginLibraryRestore()
    try {
      expect(isLibraryRestoring()).toBe(true)
      await expect(withLibraryWrite(async () => {})).rejects.toThrow('书库正在恢复')
      await expect(runAsLibraryRestore(() => withLibraryWrite(async () => 'index rebuilt'))).resolves.toBe('index rebuilt')
    } finally {
      release()
    }
    expect(isLibraryRestoring()).toBe(false)
  })
})

describe('book mutation claim（删除/还原/清空原子占位）', () => {
  it('占位与忙判定同同步段：忙时不占位，占位后后来者被拒，释放后可再占', () => {
    const busy = tryBeginBookMutation(() => 'AI 任务进行中，请等待完成后再操作')
    expect(busy).toEqual({ ok: false, message: 'AI 任务进行中，请等待完成后再操作' })
    expect(isBookMutationInProgress()).toBe(false)

    const claim = tryBeginBookMutation(() => null)
    expect(claim.ok).toBe(true)
    expect(isBookMutationInProgress()).toBe(true)
    // AI/导入入口查到占位即拒绝启动；第二个删除类操作同样被拒。
    expect(tryBeginBookMutation(() => null)).toEqual({
      ok: false,
      message: '书籍删除/还原进行中，请等待完成后再操作',
    })
    if (claim.ok) claim.release()
    expect(isBookMutationInProgress()).toBe(false)
    const again = tryBeginBookMutation(() => null)
    expect(again.ok).toBe(true)
    if (again.ok) again.release()
  })

  it('嵌套占位识别为同一占位，不自等不重复计数', async () => {
    const claim = tryBeginBookMutation(() => null)
    expect(claim.ok).toBe(true)
    try {
      const inner = await runAsBookMutation(async () => {
        const nested = tryBeginBookMutation(() => '不该被调用的忙判定')
        expect(nested.ok).toBe(true)
        if (nested.ok) nested.release()
        // 内层释放不许把外层占位提前放掉。
        expect(isBookMutationInProgress()).toBe(true)
        return 'done'
      })
      expect(inner).toBe('done')
    } finally {
      if (claim.ok) claim.release()
    }
    expect(isBookMutationInProgress()).toBe(false)
  })

  it('删除类操作计入维护写：进行中 beginLibraryRestore 被挡，恢复中占位内写被拒', async () => {
    let finish!: () => void
    const deleting = withBookMutationClaim(undefined, () =>
      withLibraryWrite(() => new Promise<void>((resolve) => { finish = resolve })),
    )
    expect(isBookMutationInProgress()).toBe(true)
    expect(beginLibraryRestore).toThrow('书库正在写入')
    finish()
    await deleting
    expect(isBookMutationInProgress()).toBe(false)

    const release = beginLibraryRestore()
    try {
      await expect(
        withBookMutationClaim(undefined, () => withLibraryWrite(async () => {})),
      ).rejects.toThrow('书库正在恢复')
      expect(isBookMutationInProgress()).toBe(false)
    } finally {
      release()
    }
  })
})

describe('library path switch claim（改路径同步占位）', () => {
  it('占位同步登记、排队期不放行，切换中删除/备份入口被拒', async () => {
    let finish!: () => void
    const switching = withLibraryPathSwitch(() => new Promise<void>((resolve) => { finish = resolve }))
    expect(isLibraryPathSwitching()).toBe(true)
    expect(tryBeginBookMutation(() => null)).toEqual({
      ok: false,
      message: '书库路径正在切换，请等待完成后再操作',
    })
    expect(beginLibraryRestore).toThrow('书库路径正在切换')
    const second = withLibraryPathSwitch(async () => 'second')
    expect(isLibraryPathSwitching()).toBe(true)
    await Promise.resolve()
    finish()
    await switching
    await expect(second).resolves.toBe('second')
    expect(isLibraryPathSwitching()).toBe(false)
  })
})

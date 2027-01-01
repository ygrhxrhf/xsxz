import { describe, expect, it } from 'vitest'
import { isPlainHttpRemoteEndpoint } from './plainHttpEndpoint'

describe('isPlainHttpRemoteEndpoint', () => {
  it('远程 http 判明文，https/回环/非法不判', () => {
    expect(isPlainHttpRemoteEndpoint('http://api.example.com/v1')).toBe(true)
    expect(isPlainHttpRemoteEndpoint('https://api.example.com/v1')).toBe(false)
    expect(isPlainHttpRemoteEndpoint('http://127.0.0.1:11434/v1')).toBe(false)
    expect(isPlainHttpRemoteEndpoint('http://localhost:8080')).toBe(false)
    expect(isPlainHttpRemoteEndpoint('http://[::1]:8080')).toBe(false)
    expect(isPlainHttpRemoteEndpoint('not a url')).toBe(false)
    expect(isPlainHttpRemoteEndpoint('')).toBe(false)
  })
})

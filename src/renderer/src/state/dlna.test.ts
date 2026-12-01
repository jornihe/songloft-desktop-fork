import { afterEach, describe, expect, it, vi } from 'vitest'

import { useDlna } from './dlna'

vi.mock('./player-core', () => ({}))

afterEach(() => {
  vi.unstubAllGlobals()
  useDlna.setState({ dialogOpen: false, devices: [], discovering: false, hasSearched: false })
})

describe('投送设备搜索', () => {
  it('首次打开搜索一次，包括空列表，重新打开只显示缓存，手动刷新才再次搜索', async () => {
    const devices = vi.fn().mockResolvedValue([])
    vi.stubGlobal('window', { songloft: { cast: { devices } } })
    const { openDialog, closeDialog, loadDevices } = useDlna.getState()

    openDialog()
    closeDialog()
    openDialog()
    await vi.waitFor(() => expect(useDlna.getState().discovering).toBe(false))
    expect(devices).toHaveBeenCalledExactlyOnceWith(false, [])

    closeDialog()
    openDialog()
    expect(devices).toHaveBeenCalledTimes(1)

    await loadDevices(true)
    expect(devices).toHaveBeenCalledTimes(2)
    expect(devices).toHaveBeenLastCalledWith(true, [])
  })
})

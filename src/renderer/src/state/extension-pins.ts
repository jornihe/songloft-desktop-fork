import { useSettings } from './useSettings'
import { toast } from './useToasts'

export function useExtensionPins(): string[] {
  return useSettings((state) => state.settings.pinnedExtensions)
}

let pending = Promise.resolve()

export function toggleExtensionPin(entryPath: string): void {
  pending = pending
    .then(async () => {
      const { settings, patch } = useSettings.getState()
      const pins = settings.pinnedExtensions
      await patch({
        pinnedExtensions: pins.includes(entryPath)
          ? pins.filter((pin) => pin !== entryPath)
          : [...pins, entryPath]
      })
    })
    .catch(() => toast('扩展固定设置保存失败', 'error'))
}

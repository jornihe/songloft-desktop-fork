import { Tooltip } from './ui/Tooltip'

export function TitlebarHomeButton({ onHome }: { onHome: () => void }) {
  return (
    <Tooltip content="返回首页" side="bottom">
      <button
        type="button"
        aria-label="返回首页"
        className="flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-md pr-2 text-body font-semibold hover:bg-surface-2"
        onClick={onHome}
      >
        <span
          aria-hidden="true"
          className="brand-mark h-5 w-5 shrink-0 bg-[image:var(--logo-url)] bg-contain bg-center bg-no-repeat"
        />
        <span>SONGLOFT</span>
      </button>
    </Tooltip>
  )
}

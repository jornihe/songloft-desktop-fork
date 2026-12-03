import { Icon } from './ui/Icon'
import { Tooltip } from './ui/Tooltip'

export function PlaybackDivider() {
  return <span aria-hidden="true" className="border-line mx-1 h-4 border-l" />
}

export function PlaybackFavorite({
  liked,
  onLike,
  className
}: {
  liked?: boolean
  onLike?: () => void
  className: string
}) {
  if (liked === undefined || !onLike) return null

  return (
    <div className="absolute left-full ml-1.5 flex items-center gap-1.5">
      <PlaybackDivider />
      <Tooltip content={liked ? '取消收藏' : '收藏'}>
        <button
          type="button"
          className={`${className} heart [&.on]:text-accent [&.on_.icon]:fill-current${liked ? ' on' : ''}`}
          aria-label="收藏歌曲"
          aria-pressed={liked}
          onClick={onLike}
        >
          <Icon name="i-heart" />
        </button>
      </Tooltip>
    </div>
  )
}

import type { ReactNode } from 'react'

export function PageHeading({
  title,
  subtitle,
  actions,
  className = ''
}: {
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={`vhead flex flex-none flex-wrap items-start gap-x-4 gap-y-2 ${className}`}>
      <div className="min-w-0">
        <h1 className="vh-title text-ink text-head font-bold tracking-[.2px]">{title}</h1>
        {subtitle ? <p className="vh-sub text-ink-3 text-label mt-[3px]">{subtitle}</p> : null}
      </div>
      {actions ? (
        <div className="vh-acts ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  )
}

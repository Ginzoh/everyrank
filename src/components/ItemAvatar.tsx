'use client'
import { useState } from 'react'
import { hue, initials } from '@/lib/ui-model'

export default function ItemAvatar({
  title,
  src,
  className = '',
  eager = false,
}: {
  title: string
  src?: string | null
  className?: string
  eager?: boolean
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const color = hue(title)
  return (
    <span
      className={'avatar ' + className}
      style={{
        backgroundImage: `linear-gradient(140deg, hsl(${color} 45% 28%), hsl(${(color + 45) % 360} 63% 47%))`,
      }}
    >
      {src && src !== failed ? (
        <img
          src={src}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(src)}
        />
      ) : (
        <span aria-hidden="true">{initials(title)}</span>
      )}
    </span>
  )
}

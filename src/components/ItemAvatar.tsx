'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { hue, initials } from '@/lib/ui-model'

function computeObjectPosition(w: number, h: number): string {
  if (!w || !h) return '50% 20%'
  if (h > w * 1.55) return '50% 8%'
  if (h > w * 1.15) return '50% 18%'
  return '50% 50%'
}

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
  const imgRef = useRef<HTMLImageElement>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [objectPosition, setObjectPosition] = useState<string>('50% 20%')
  const color = hue(title)

  const syncFraming = useCallback((el: HTMLImageElement | null) => {
    if (!el || !el.naturalWidth || !el.naturalHeight) return
    setObjectPosition(computeObjectPosition(el.naturalWidth, el.naturalHeight))
  }, [])

  useEffect(() => {
    setObjectPosition('50% 20%')
    const el = imgRef.current
    if (el?.complete && el.naturalWidth > 0) {
      syncFraming(el)
    }
  }, [src, syncFraming])

  return (
    <span
      className={'avatar ' + className}
      style={{
        backgroundImage: `linear-gradient(140deg, hsl(${color} 45% 28%), hsl(${(color + 45) % 360} 63% 47%))`,
      }}
    >
      {src && src !== failed ? (
        <img
          ref={imgRef}
          src={src}
          alt=""
          style={{ objectPosition }}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={(e) => syncFraming(e.currentTarget)}
          onError={() => setFailed(src)}
        />
      ) : (
        <span aria-hidden="true">{initials(title)}</span>
      )}
    </span>
  )
}

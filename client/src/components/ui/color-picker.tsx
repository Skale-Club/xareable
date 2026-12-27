import * as React from "react"
import { useEffect, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useTranslation } from "@/hooks/useTranslation"
import { cn } from "@/lib/utils"

// Convert hex to HSV
function hexToHsv(hex: string): { h: number; s: number; v: number } | null {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
    if (!result) return null

    let r = parseInt(result[1], 16) / 255
    let g = parseInt(result[2], 16) / 255
    let b = parseInt(result[3], 16) / 255

    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    const d = max - min

    let h = 0
    const s = max === 0 ? 0 : d / max
    const v = max

    if (max !== min) {
        switch (max) {
            case r:
                h = ((g - b) / d + (g < b ? 6 : 0)) / 6
                break
            case g:
                h = ((b - r) / d + 2) / 6
                break
            case b:
                h = ((r - g) / d + 4) / 6
                break
        }
    }

    return { h: h * 360, s: s * 100, v: v * 100 }
}

// Convert HSV to hex
function hsvToHex(h: number, s: number, v: number): string {
    s /= 100
    v /= 100

    const c = v * s
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
    const m = v - c

    let r = 0, g = 0, b = 0

    if (h >= 0 && h < 60) {
        r = c; g = x; b = 0
    } else if (h >= 60 && h < 120) {
        r = x; g = c; b = 0
    } else if (h >= 120 && h < 180) {
        r = 0; g = c; b = x
    } else if (h >= 180 && h < 240) {
        r = 0; g = x; b = c
    } else if (h >= 240 && h < 300) {
        r = x; g = 0; b = c
    } else {
        r = c; g = 0; b = x
    }

    const toHex = (n: number) => {
        const hex = Math.round((n + m) * 255).toString(16)
        return hex.length === 1 ? "0" + hex : hex
    }

    return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

// Preset colors
const PRESET_COLORS = [
    "#ef4444", "#f97316", "#f59e0b", "#eab308", "#84cc16",
    "#22c55e", "#10b981", "#14b8a6", "#06b6d4", "#0ea5e9",
    "#3b82f6", "#6366f1", "#8b5cf6", "#a855f7", "#d946ef",
    "#ec4899", "#f43f5e", "#78716c", "#64748b", "#1e293b",
]

const HEX = /^#[0-9A-Fa-f]{6}$/

/** A color swatch that opens a picker. */
export function ColorPicker({ value, onChange, label, disabled, className, testId }: {
  value: string
  onChange: (color: string) => void
  label: string
  disabled?: boolean
  className?: string
  testId?: string
}) {
  const { t } = useTranslation()
  const [hsv, setHsv] = useState({ h: 0, s: 0, v: 100 })
  const [hex, setHex] = useState(value)
  const sent = useRef("")
  const area = useRef<HTMLDivElement>(null)
  const hue = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setHex(value)
    // Grey and black have no hue of their own, so the picker keeps the one being dragged.
    if (value === sent.current) return
    const next = hexToHsv(value)
    if (next) setHsv(next)
  }, [value])

  function pick(next: typeof hsv) {
    const color = hsvToHex(next.h, next.s, next.v)
    sent.current = color
    setHsv(next)
    onChange(color)
  }

  function drag(target: "area" | "hue") {
    const move = (event: React.PointerEvent) => {
      const box = (target === "area" ? area : hue).current!.getBoundingClientRect()
      const x = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))
      const y = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height))
      pick(target === "area" ? { ...hsv, s: x * 100, v: 100 - y * 100 } : { ...hsv, h: x * 360 })
    }
    return {
      onPointerDown: (event: React.PointerEvent) => { event.currentTarget.setPointerCapture(event.pointerId); move(event) },
      onPointerMove: (event: React.PointerEvent) => { if (event.buttons) move(event) },
    }
  }

  function typeHex(text: string) {
    const next = text.startsWith("#") ? text : `#${text}`
    setHex(next)
    if (HEX.test(next)) onChange(next)
  }

  return (
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" disabled={disabled} aria-label={`${label}: ${value}`} data-testid={testId} style={{ backgroundColor: value }}
            className={cn("block outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default", className)} />
        </PopoverTrigger>
        <PopoverContent className="w-72 space-y-4 p-4" align="start">
          <p className="text-sm font-medium">{label}</p>
          <div ref={area} {...drag("area")} className="relative h-40 w-full cursor-crosshair touch-none overflow-hidden rounded-md border"
            style={{ background: `linear-gradient(to top, black, transparent), linear-gradient(to right, white, ${hsvToHex(hsv.h, 100, 100)})` }}>
            <span className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ring-1 ring-black/40"
              style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%`, backgroundColor: value }} />
          </div>
          <div ref={hue} {...drag("hue")} className="relative h-4 w-full cursor-pointer touch-none rounded-full border"
            style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}>
            <span className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ring-1 ring-black/40"
              style={{ left: `${(hsv.h / 360) * 100}%`, backgroundColor: hsvToHex(hsv.h, 100, 100) }} />
          </div>
          <Input aria-label="HEX" value={hex} maxLength={7} spellCheck={false} className="font-mono uppercase"
            onChange={event => typeHex(event.target.value)} onBlur={() => { if (!HEX.test(hex)) setHex(value) }} />
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{t("Presets")}</p>
            <div className="grid grid-cols-10 gap-1">
              {PRESET_COLORS.map(color => (
                <button key={color} type="button" aria-label={color} aria-pressed={value.toLowerCase() === color} style={{ backgroundColor: color }}
                  onClick={() => onChange(color)}
                  className={cn("aspect-square rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", value.toLowerCase() === color && "ring-2 ring-foreground")} />
              ))}
            </div>
          </div>
        </PopoverContent>
      </Popover>
  )
}

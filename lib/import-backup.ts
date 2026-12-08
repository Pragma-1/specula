type Layouts = Record<string, Array<Record<string, unknown>> | undefined>
type OldConfig = { version?: unknown; settings?: Record<string, unknown>; boards?: Array<{ layouts?: Layouts }> }

/**
 * Backup files in the format before Specula 1.0 (versions 1 to 3): the same boards, blocks and
 * settings, with a few things named differently, and in versions 1 and 2 a coarser grid. Used only
 * when a backup file is restored in the settings; Specula's own files pass through unchanged.
 * Specula's files are version 1 too, but always have "tint" (written with every save and export),
 * which no older file has.
 */
export function fromOlderBackup(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw
  const cfg = raw as OldConfig
  const version = cfg.version ?? 1
  const older = version === 2 || version === 3 || (version === 1 && cfg.settings?.tint === undefined)
  if (!older) return raw
  const settings: Record<string, unknown> = { ...(cfg.settings ?? {}) }

  // The header band became the top bar's tint.
  const band = settings.band as { light?: string; dark?: string } | undefined
  if (settings.band !== undefined) {
    if (settings.tint === undefined) settings.tint = settings.band
    delete settings.band
  }

  // Up to version 3 of the old format one background was in use at a time ("mode"); even older
  // files had only an image. Now they are layers, each with its own switch.
  let bg = settings.background as Record<string, unknown> | undefined
  if (bg && typeof bg === "object" && !("base" in bg)) {
    const mode = typeof bg.mode === "string" ? bg.mode : bg.imageUrl ? "image" : "theme"
    const { mode: _mode, ...rest } = bg
    bg = { ...rest, base: mode === "color" ? "color" : "theme", gradientOn: mode === "gradient", imageOn: mode === "image" }
  }
  if (bg && typeof bg === "object") {
    if (bg.gradient === "tidepool") bg = { ...bg, gradient: "rockpool" }
    settings.background = bg
  }

  if (settings.title === undefined || settings.title === "Tidedeck") settings.title = "Specula"

  // The old default look becomes Specula's (black and white); a look of your own stays.
  const preset = settings.preset ?? "tide"
  const untouched =
    preset === "tide" &&
    String(settings.accent ?? "#8eaedb").toLowerCase() === "#8eaedb" &&
    !settings.accentLight &&
    (settings.font ?? "inter") === "inter" &&
    (!bg || bg.base !== "color") &&
    !bg?.gradientOn &&
    !band?.light &&
    !band?.dark
  if (untouched) {
    settings.preset = "neutral"
    settings.accent = "#fafafa"
    settings.accentLight = "#171717"
    settings.tint = { light: "", dark: "" }
  } else {
    if (preset === "tide") settings.preset = "slate"
    // The old default accent, kept by a look of your own
    if (settings.accent === undefined) settings.accent = "#8eaedb"
  }

  return { ...cfg, version: 1, settings, boards: version === 3 ? cfg.boards : finerGrid(cfg.boards, version === 1 ? 4 : 2) }
}

/** Version 1 had a grid 4 times coarser across and 6 times down, version 2 twice and 3 times. */
function finerGrid(boards: OldConfig["boards"], across: number): OldConfig["boards"] {
  if (!Array.isArray(boards)) return boards
  const f: Record<string, number> = { x: across, w: across, y: across * 1.5, h: across * 1.5 }
  return boards.map((b) => {
    if (!b || typeof b !== "object" || !b.layouts || typeof b.layouts !== "object") return b
    const layouts: Layouts = {}
    for (const [bp, items] of Object.entries(b.layouts)) {
      layouts[bp] = Array.isArray(items)
        ? items.map((it) => {
            if (!it || typeof it !== "object") return it
            const out = { ...it }
            for (const k of ["x", "y", "w", "h"]) if (typeof out[k] === "number") out[k] = (out[k] as number) * f[k]
            return out
          })
        : items
    }
    return { ...b, layouts }
  })
}

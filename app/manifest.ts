import type { MetadataRoute } from "next"
import { getConfig } from "@/lib/server/store"

export const dynamic = "force-dynamic"

/** Lets phones and desktops install Specula as an app (own window, home-screen icon). */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  let name = "Specula"
  try {
    const { config } = await getConfig()
    name = config.settings.requireLoginToView ? "Specula" : config.settings.title || "Specula"
  } catch {}
  return {
    name,
    short_name: name.slice(0, 12),
    description: "Self-hosted dashboard",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#111111",
    theme_color: "#171717",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  }
}

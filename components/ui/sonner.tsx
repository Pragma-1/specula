"use client"

import { useIsDark } from "@/hooks/use-is-dark"
import { Toaster as Sonner, type ToasterProps } from "sonner"

export function Toaster(props: ToasterProps) {
  const dark = useIsDark()
  return (
    <Sonner
      theme={dark ? "dark" : "light"}
      position="bottom-center"
      style={
        {
          "--normal-bg": "var(--sheet)",
          "--normal-text": "var(--ink)",
          "--normal-border": "var(--line)",
          "--border-radius": "0.75rem",
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

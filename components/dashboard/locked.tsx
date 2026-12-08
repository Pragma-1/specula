"use client"

import { Lock } from "lucide-react"
import { PasswordForm } from "@/components/dashboard/auth-dialog"
import { BrandMark } from "@/components/dashboard/brand-mark"

/** Shown instead of the dashboard when "Require sign-in to view" is on. */
export function Locked({ title }: { title: string }) {
  return (
    <>
      <header className="bar">
        <div className="mx-auto flex min-h-10 max-w-[var(--page-max,105rem)] items-center gap-2.5 px-4 py-2.5 sm:px-6 lg:px-10">
          <span className="brand-mark">
            <BrandMark className="size-4" />
          </span>
          <span className="text-[0.9375rem] font-semibold tracking-[-0.01em]">{title}</span>
        </div>
      </header>
      <main className="relative grid place-items-center px-4 pt-16 pb-16">
        <div className="block-surface w-full max-w-sm rounded-[var(--radius)] p-6">
          <Lock className="mb-4 size-6" aria-hidden />
          <h1 className="text-2xl font-bold tracking-[-0.02em]">Sign in</h1>
          <p className="mt-1 mb-5 text-sm text-muted-foreground">This dashboard is only visible to signed-in users.</p>
          <PasswordForm mode="login" onDone={() => window.location.reload()} />
        </div>
      </main>
    </>
  )
}

"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { CheckCircle2, Loader2, Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Field, ToggleRow, httpError } from "@/components/dashboard/fields"
import { AppIcon } from "@/components/widgets/app-tile"
import { CATEGORIES, SERVICES, SERVICE_IDS, type CredentialKey, type ServiceId } from "@/lib/integrations/catalog"
import { cn } from "@/lib/utils"

export type ConnectionInfo = {
  id: string
  service: ServiceId
  name: string
  url: string
  insecureTls: boolean
  username: string
  hasApiKey: boolean
  hasPassword: boolean
  usedBy: number
}

/** Fired after a connection was added, changed or removed, so every list loads again. */
const CHANGED = "sp-connections"

/** The saved connections (admin only; without their secrets). */
export function useConnections() {
  const [list, setList] = useState<ConnectionInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/connections", { cache: "no-store" })
      const body = (await res.json().catch(() => null)) as { connections?: ConnectionInfo[]; error?: string } | null
      if (!res.ok || !body?.connections) throw new Error(body?.error ?? `HTTP ${res.status}`)
      setList(body.connections)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    void load()
    window.addEventListener(CHANGED, load)
    return () => window.removeEventListener(CHANGED, load)
  }, [load])
  return { list, error }
}

export const ServiceIcon = ({ service, className }: { service: ServiceId; className?: string }) => (
  <AppIcon app={{ icon: `sh:${SERVICES[service].icon}`, url: "", name: SERVICES[service].name }} className={className} />
)

async function post(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string; detail?: string; id?: string }> {
  try {
    const res = await fetch("/api/connections", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    const json = (await res.json().catch(() => null)) as { error?: string; detail?: string; id?: string } | null
    return res.ok ? { ok: true, detail: json?.detail, id: json?.id } : { ok: false, error: json?.error ?? `HTTP ${res.status}` }
  } catch {
    return { ok: false, error: "Can't reach the Specula server." }
  }
}

export function ConnectionsTab() {
  const { list, error } = useConnections()
  const [editing, setEditing] = useState<ConnectionInfo | "new" | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)

  if (editing) return <ConnectionForm initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} />

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        Connect Specula to your services once; any “Service” block can then show their data and buttons. Keys and passwords are tested before they're
        saved, stored encrypted on the Specula server, and never sent to a browser.
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!list && !error && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading" />}
      {list && list.length === 0 && <p className="text-sm text-muted-foreground">No connections yet.</p>}
      {list && list.length > 0 && (
        <ul className="grid gap-1.5">
          {list.map((c) => (
            <li key={c.id} className="flex items-center gap-3 rounded-lg border px-3 py-2">
              <ServiceIcon service={c.service} className="size-7 text-sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{c.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {SERVICES[c.service].name} · {c.url}
                  {c.usedBy > 0 && ` · in ${c.usedBy} block${c.usedBy === 1 ? "" : "s"}`}
                </p>
              </div>
              {removing === c.id ? (
                <>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={async () => {
                      const r = await post({ action: "remove", id: c.id })
                      setRemoving(null)
                      if (!r.ok) return toast.error("Couldn't remove it", { description: r.error })
                      window.dispatchEvent(new Event(CHANGED))
                    }}
                  >
                    Remove{c.usedBy > 0 ? ` from ${c.usedBy} block${c.usedBy === 1 ? "" : "s"}` : ""}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>
                    Keep
                  </Button>
                </>
              ) : (
                <>
                  <Button size="icon" variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}>
                    <Pencil />
                  </Button>
                  <Button size="icon" variant="ghost" aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c.id)}>
                    <Trash2 />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <Button variant="secondary" className="w-fit" onClick={() => setEditing("new")}>
        <Plus /> Add connection
      </Button>
    </div>
  )
}

export function ServiceSelect({ value, onChange, id }: { value: ServiceId | ""; onChange: (v: ServiceId) => void; id?: string }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => onChange(v as ServiceId)}>
      <SelectTrigger id={id}>
        <SelectValue placeholder="Pick a service" />
      </SelectTrigger>
      <SelectContent className="max-h-80">
        {CATEGORIES.map((cat) => (
          <SelectGroup key={cat}>
            <SelectLabel>{cat}</SelectLabel>
            {SERVICE_IDS.filter((s) => SERVICES[s].category === cat).map((s) => (
              <SelectItem key={s} value={s}>
                {SERVICES[s].name}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

function ConnectionForm({ initial, onClose, onSaved }: { initial: ConnectionInfo | null; onClose: () => void; onSaved?: (id: string) => void }) {
  const [service, setService] = useState<ServiceId | "">(initial?.service ?? "")
  const [name, setName] = useState(initial?.name ?? "")
  const [url, setUrl] = useState(initial?.url ?? "")
  const [insecureTls, setInsecureTls] = useState(initial?.insecureTls ?? false)
  const [values, setValues] = useState<Record<CredentialKey, string>>({ apiKey: "", username: initial?.username ?? "", password: "" })
  const [clear, setClear] = useState<CredentialKey[]>([])
  const [busy, setBusy] = useState<"test" | "save" | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const def = service ? SERVICES[service] : null
  const urlError = httpError(url) ?? (def?.httpsOnly && url && !/^https:\/\//i.test(url.trim()) ? `${def.name} needs https://` : null)
  const saved = (k: CredentialKey) => !!initial && !clear.includes(k) && (k === "apiKey" ? initial.hasApiKey : k === "password" ? initial.hasPassword : false)

  // A different service means different fields.
  useEffect(() => setResult(null), [service, url, values, insecureTls])

  const missing = useMemo(
    () => !!def && def.fields.some((f) => !f.optional && !values[f.key].trim() && !saved(f.key)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [def, values, clear, initial],
  )

  const submit = async (action: "test" | "save") => {
    if (!def) return
    setBusy(action)
    const r = await post({ action, id: initial?.id, service, name, url: url.trim(), insecureTls, ...values, clear })
    setBusy(null)
    if (!r.ok) return setResult({ ok: false, text: r.error ?? "Failed" })
    if (action === "test") return setResult({ ok: true, text: `Works: ${r.detail}` })
    toast(initial ? "Connection saved" : "Connection added", { description: r.detail })
    window.dispatchEvent(new Event(CHANGED))
    if (r.id) onSaved?.(r.id)
    onClose()
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void submit("save")
      }}
    >
      <h3 className="text-sm font-semibold">{initial ? `Edit ${initial.name}` : "Add a connection"}</h3>
      <Field label="Service">
        {(id) =>
          initial ? (
            <div className="flex h-9 items-center gap-2 text-sm">
              <ServiceIcon service={initial.service} className="size-5 text-xs" />
              {SERVICES[initial.service].name}
            </div>
          ) : (
            <ServiceSelect id={id} value={service} onChange={setService} />
          )
        }
      </Field>
      {def && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" hint="As it appears in block settings.">
              {(id) => <Input id={id} value={name} maxLength={60} placeholder={def.name} onChange={(e) => setName(e.target.value)} />}
            </Field>
            <Field label="Address" error={urlError} hint="As seen from the Specula server.">
              {(id) => <Input id={id} value={url} placeholder={def.urlPlaceholder} autoComplete="off" spellCheck={false} onChange={(e) => setUrl(e.target.value)} />}
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {def.fields.map((f) => (
              <Field key={f.key} label={`${f.label}${f.optional ? " (optional)" : ""}`}>
                {(id) => (
                  <div className="flex gap-2">
                    <Input
                      id={id}
                      type={f.secret ? "password" : "text"}
                      autoComplete={f.secret ? "new-password" : "off"}
                      spellCheck={false}
                      value={values[f.key]}
                      placeholder={saved(f.key) ? "Saved; type to replace" : f.placeholder}
                      onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                    />
                    {f.secret && f.optional && saved(f.key) && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => setClear((c) => [...c, f.key])}>
                        Clear
                      </Button>
                    )}
                  </div>
                )}
              </Field>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{def.help}</p>
          {url.trim().toLowerCase().startsWith("https://") && (
            <ToggleRow
              label="Accept self-signed certificates"
              description="Only for a service on your own network that uses its own certificate (Proxmox, TrueNAS, a NAS). The connection is still encrypted, but not checked."
              checked={insecureTls}
              onCheckedChange={setInsecureTls}
            />
          )}
          {result && (
            <p className={cn("flex items-start gap-1.5 text-sm", result.ok ? "text-ok" : "text-destructive")} role="status">
              {result.ok && <CheckCircle2 className="mt-0.5 size-4 shrink-0" />}
              {result.text}
            </p>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!def || !url.trim() || !!urlError || missing || !!busy}>
          {busy === "save" && <Loader2 className="animate-spin" />}
          {initial ? "Test and save" : "Test and add"}
        </Button>
        <Button type="button" variant="outline" disabled={!def || !url.trim() || !!urlError || missing || !!busy} onClick={() => void submit("test")}>
          {busy === "test" && <Loader2 className="animate-spin" />}
          Test only
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

export { ConnectionForm }

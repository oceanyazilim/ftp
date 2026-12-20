"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus, X, Copy } from "lucide-react";
import { api } from "@/lib/client";
import { Banner, Field } from "@/components/ui/primitives";
import { Modal, RowActions, useToast } from "@/components/ui/overlay";
import { useT } from "@/components/shell/I18n";

interface Role { key: string; name: string }
interface Grant { id: string; role: { key: string; name: string }; label: { id: string; name: string } | null; artist: { id: string; displayName: string } | null; organizationId: string | null }
export interface UserRow { id: string; email: string; displayName: string; status: string; lastLoginAt: string | null; lockedUntil: string | null; roles: Grant[] }

export function InviteUserButton({ roles, labels, artists }: { roles: Role[]; labels: { id: string; name: string }[]; artists: { id: string; displayName: string }[] }) {
  const router = useRouter();
  const t = useT();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ email: "", displayName: "", roleKey: "VIEWER", labelId: "", artistId: "", password: "", mode: "invite" as "invite" | "password" });
  const [link, setLink] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button className="btn btn-primary" onClick={() => { setOpen(true); setLink(null); setErr(null); }}><Plus className="h-4 w-4" />{t("Invite user")}</button>
      <Modal open={open} onOpenChange={setOpen} title={t("Add a user")} width={560}
        footer={link ? <button className="btn" onClick={() => setOpen(false)}>{t("Close")}</button> : <><button className="btn" onClick={() => setOpen(false)}>{t("Cancel")}</button><button className="btn btn-primary" onClick={async () => {
          setErr(null);
          try {
            const r = await api<{ invitationLink?: string | null }>("/api/users", { body: { email: v.email, displayName: v.displayName, roleKey: v.roleKey, labelId: v.labelId || null, artistId: v.artistId || null, password: v.mode === "password" ? v.password : undefined } });
            router.refresh();
            if (r.invitationLink) setLink(r.invitationLink); else setOpen(false);
          } catch (e) { setErr(t((e as Error).message)); }
        }}>{v.mode === "invite" ? t("Create invitation") : t("Create user")}</button></>}>
        {link ? (
          <div className="space-y-2 text-[13.5px]">
            <Banner tone="success" title={t("Invitation created")}>{t("Send this one-time link to the user through a channel you trust. It expires in 7 days. No email is sent automatically.")}</Banner>
            <div className="flex gap-2"><input className="input mono text-[12px]" readOnly value={link} /><button className="btn" onClick={() => navigator.clipboard.writeText(link)}><Copy className="h-4 w-4" />{t("Copy")}</button></div>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <Field label={t("Email")} htmlFor="ie" required><input id="ie" className="input" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
            <Field label={t("Display name")} htmlFor="in" required><input id="in" className="input" value={v.displayName} onChange={(e) => setV({ ...v, displayName: e.target.value })} /></Field>
            <Field label={t("Role")} htmlFor="ir"><select id="ir" className="input" value={v.roleKey} onChange={(e) => setV({ ...v, roleKey: e.target.value })}>{roles.map((r) => <option key={r.key} value={r.key}>{t(r.name)}</option>)}</select></Field>
            <Field label={t("Restrict to label")} htmlFor="il" hint={t("Optional. Limits catalog access to one label.")}><select id="il" className="input" value={v.labelId} onChange={(e) => setV({ ...v, labelId: e.target.value })}><option value="">{t("All labels")}</option>{labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
            {v.roleKey === "ARTIST" && <Field label={t("Artist")} htmlFor="ia" hint={t("The user sees releases of this artist only.")}><select id="ia" className="input" value={v.artistId} onChange={(e) => setV({ ...v, artistId: e.target.value })}><option value="">{t("Select…")}</option>{artists.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}</select></Field>}
            <div className="flex gap-4 text-[13px] md:col-span-2">
              <label className="flex items-center gap-2"><input type="radio" checked={v.mode === "invite"} onChange={() => setV({ ...v, mode: "invite" })} />{t("Create invitation link")}</label>
              <label className="flex items-center gap-2"><input type="radio" checked={v.mode === "password"} onChange={() => setV({ ...v, mode: "password" })} />{t("Set an initial password")}</label>
            </div>
            {v.mode === "password" && <Field label={t("Initial password")} htmlFor="ip" className="md:col-span-2" hint={t("Share it securely; the user should change it after signing in.")}><input id="ip" type="password" autoComplete="new-password" className="input" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>}
            {err && <div className="md:col-span-2"><Banner tone="error">{err}</Banner></div>}
          </div>
        )}
      </Modal>
    </>
  );
}

export function UserRowActions({ user, roles, labels, self }: { user: UserRow; roles: Role[]; labels: { id: string; name: string }[]; self: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [grantOpen, setGrantOpen] = useState(false);
  const [g, setG] = useState({ roleKey: "VIEWER", labelId: "" });
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast("success", ok); router.refresh(); } catch (e) { toast("error", t((e as Error).message)); } };
  return (
    <>
      <RowActions actions={[
        { label: t("Add role"), onSelect: () => setGrantOpen(true) },
        { label: user.status === "DISABLED" ? t("Enable user") : t("Disable user (revokes sessions)"), hidden: self, danger: user.status !== "DISABLED", onSelect: () => run(() => api(`/api/users/${user.id}`, { method: "PATCH", body: { status: user.status === "DISABLED" ? "ACTIVE" : "DISABLED" } }), t("User updated")) },
      ]} />
      <Modal open={grantOpen} onOpenChange={setGrantOpen} title={t("Add role — {name}", { name: user.displayName })} width={460}
        footer={<><button className="btn" onClick={() => setGrantOpen(false)}>{t("Cancel")}</button><button className="btn btn-primary" onClick={() => run(async () => { await api(`/api/users/${user.id}`, { body: { roleKey: g.roleKey, labelId: g.labelId || null } }); setGrantOpen(false); }, t("Role added"))}>{t("Add role")}</button></>}>
        <div className="space-y-3">
          <Field label={t("Role")}><select className="input" value={g.roleKey} onChange={(e) => setG({ ...g, roleKey: e.target.value })}>{roles.map((r) => <option key={r.key} value={r.key}>{t(r.name)}</option>)}</select></Field>
          <Field label={t("Restrict to label")}><select className="input" value={g.labelId} onChange={(e) => setG({ ...g, labelId: e.target.value })}><option value="">{t("All labels")}</option>{labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        </div>
      </Modal>
    </>
  );
}

export function GrantChip({ grant, removable }: { grant: Grant; removable: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  return (
    <span className="mr-1 mb-1 inline-flex items-center gap-1 rounded-[3px] bg-[#eef0f2] px-1.5 py-0.5 text-[12px]">
      {t(grant.role.name)}{grant.label && <span className="text-ink-2">· {grant.label.name}</span>}{grant.artist && <span className="text-ink-2">· {grant.artist.displayName}</span>}{grant.organizationId === null && <span className="text-ink-2">· {t("global")}</span>}
      {removable && <button aria-label={t("Remove role")} onClick={async () => { try { await api(`/api/role-grants/${grant.id}`, { method: "DELETE" }); router.refresh(); } catch (e) { toast("error", t((e as Error).message)); } }}><X className="h-3 w-3" /></button>}
    </span>
  );
}

export function PermissionMatrix({ roles, permissions, editable }: { roles: { id: string; key: string; name: string; permissions: string[] }[]; permissions: { key: string; description: string }[]; editable: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [state, setState] = useState(() => Object.fromEntries(roles.map((r) => [r.id, new Set(r.permissions)])));
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const toggle = (roleId: string, p: string) => {
    setState((s) => { const n = new Set(s[roleId]); if (n.has(p)) n.delete(p); else n.add(p); return { ...s, [roleId]: n }; });
    setDirty((d) => new Set(d).add(roleId));
  };
  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="tbl min-w-[1100px] text-[12.5px]">
          <thead><tr><th>{t("Permission")}</th>{roles.map((r) => <th key={r.id} className="whitespace-normal text-center">{t(r.name)}</th>)}</tr></thead>
          <tbody>{permissions.map((p) => (
            <tr key={p.key} className="[&>td]:h-9">
              <td><span className="mono">{p.key}</span><div className="text-[11.5px] text-ink-3">{t(p.description)}</div></td>
              {roles.map((r) => <td key={r.id} className="text-center"><input type="checkbox" aria-label={`${t(r.name)}: ${p.key}`} checked={state[r.id]!.has(p.key)} disabled={!editable || r.key === "SUPER_ADMIN"} onChange={() => toggle(r.id, p.key)} /></td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
      {editable && (
        <div className="mt-3 flex items-center gap-3">
          <button className="btn btn-primary" disabled={!dirty.size} onClick={async () => {
            try { for (const id of dirty) await api(`/api/roles/${id}`, { method: "PUT", body: { permissions: [...state[id]!] } }); setDirty(new Set()); toast("success", t("Role permissions saved")); router.refresh(); } catch (e) { toast("error", t((e as Error).message)); }
          }}>{t("Save changes")}</button>
          {dirty.size > 0 && <span className="text-[12.5px] text-warning">{t("{count} role(s) changed", { count: dirty.size })}</span>}
        </div>
      )}
    </div>
  );
}

export function OrganizationForm({ org }: { org: null | { id: string; name: string; slug: string; storageQuotaBytes: string | null } }) {
  const router = useRouter();
  const t = useT();
  const [v, setV] = useState({ name: org?.name ?? "", slug: org?.slug ?? "", quota: org?.storageQuotaBytes ? String(Number(org.storageQuotaBytes) / 1024 ** 3) : "" });
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={async (e) => {
      e.preventDefault(); setErr(null);
      try {
        const body = { name: v.name, slug: v.slug, storageQuotaGb: v.quota ? Number(v.quota) : null };
        if (org) await api(`/api/organizations/${org.id}`, { method: "PUT", body }); else await api("/api/organizations", { body });
        if (!org) setV({ name: "", slug: "", quota: "" });
        router.refresh();
      } catch (x) { setErr(t((x as Error).message)); }
    }}>
      <Field label={t("Name")}><input className="input w-[240px]" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
      <Field label={t("Slug")}><input className="input mono w-[180px]" value={v.slug} onChange={(e) => setV({ ...v, slug: e.target.value })} /></Field>
      <Field label={t("Storage quota (GB)")}><input className="input w-[140px]" inputMode="numeric" value={v.quota} onChange={(e) => setV({ ...v, quota: e.target.value })} placeholder={t("None")} /></Field>
      <button className="btn btn-primary">{org ? t("Save") : t("Create organization")}</button>
      {err && <span className="text-[12.5px] text-error">{err}</span>}
    </form>
  );
}

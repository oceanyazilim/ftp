"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { KeyRound, ShieldAlert, ShieldCheck, Upload, Plug } from "lucide-react";
import { api } from "@/lib/client";
import { Banner, Field, KeyValues } from "@/components/ui/primitives";
import { Modal, useToast } from "@/components/ui/overlay";
import { useLocale, useT } from "@/components/shell/I18n";

export interface ConnectionView {
  id: string; version: number; partnerId: string; name: string; environment: "PRODUCTION" | "TEST"; host: string; port: number | null; username: string; remoteRoot: string;
  authMethod: "KEY" | "PASSWORD" | "KEY_PASSWORD" | null; connectTimeoutSec: number; uploadTimeoutSec: number; maxRetries: number; privateKeyAlgorithm: string | null;
  hostKeyAlgorithm: string | null; hostKeyFingerprint: string | null; hostKeyVerifiedAt: string | null; observedKeyAlgorithm: string | null; observedKeyFingerprint: string | null;
  lastTestAt: string | null; lastTestResult: string | null;
  credentials: { password: string; privateKey: string; passphrase: string; hostKey: string }; missing: string[];
}

const schema = z.object({
  name: z.string().trim().min(1, "Required").max(200), environment: z.enum(["PRODUCTION", "TEST"]),
  host: z.string().trim().min(1, "Required").regex(/^[A-Za-z0-9.-]+$/, "DNS name or IP address"), port: z.string().regex(/^$|^\d{1,5}$/, "Port number"),
  username: z.string().trim().min(1, "Required").max(100), remoteRoot: z.string().trim().regex(/^\//, "Must start with /"),
  authMethod: z.enum(["", "KEY", "PASSWORD", "KEY_PASSWORD"]), connectTimeoutSec: z.coerce.number().int().min(5).max(300),
  uploadTimeoutSec: z.coerce.number().int().min(30).max(86400), maxRetries: z.coerce.number().int().min(0).max(10),
  password: z.string().max(1000), passphrase: z.string().max(1000),
});
type V = z.infer<typeof schema>;

/**
 * SFTP connection settings. Secret fields are write-only: after saving, the
 * UI only shows "Configured / Not configured". Port 22 is never assumed.
 */
export function ConnectionEditor({ partnerId, conn, defaults }: { partnerId: string; conn: ConnectionView | null; defaults: { host: string; username: string; remoteRoot: string } }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const tm = (m?: string) => (m ? t(m) : m);
  const [err, setErr] = useState<string | null>(null);
  const [keyText, setKeyText] = useState<string | null>(null);
  const [keyName, setKeyName] = useState<string | null>(null);
  const [clear, setClear] = useState<{ password?: boolean; privateKey?: boolean; passphrase?: boolean }>({});
  const form = useForm<V>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      name: conn?.name ?? "Zvonko Digital", environment: conn?.environment ?? "PRODUCTION", host: conn?.host ?? defaults.host, port: conn ? String(conn.port ?? "") : defaults.host === "sftp.zvonkodigital.ru" ? "11022" : "",
      username: conn?.username ?? defaults.username, remoteRoot: conn?.remoteRoot ?? defaults.remoteRoot, authMethod: conn?.authMethod ?? (defaults.host === "sftp.zvonkodigital.ru" ? "KEY_PASSWORD" : ""), connectTimeoutSec: conn?.connectTimeoutSec ?? 30,
      uploadTimeoutSec: conn?.uploadTimeoutSec ?? 600, maxRetries: conn?.maxRetries ?? 3, password: "", passphrase: "",
    },
  });
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = form;
  const auth = watch("authMethod");
  const env = watch("environment");

  const save = handleSubmit(async (v) => {
    setErr(null);
    const body = {
      version: conn?.version, partnerId, name: v.name, environment: v.environment, host: v.host, port: v.port ? Number(v.port) : null, username: v.username, remoteRoot: v.remoteRoot,
      authMethod: v.authMethod || null, connectTimeoutSec: v.connectTimeoutSec, uploadTimeoutSec: v.uploadTimeoutSec, maxRetries: v.maxRetries,
      password: clear.password ? null : v.password || undefined, passphrase: clear.passphrase ? null : v.passphrase || undefined, privateKey: clear.privateKey ? null : keyText ?? undefined,
    };
    try {
      if (conn) await api(`/api/connections/${conn.id}`, { method: "PUT", body });
      else await api(`/api/connections`, { body });
      toast("success", t("Connection saved. Secrets are stored encrypted and are not shown again."));
      form.reset({ ...v, password: "", passphrase: "" });
      setKeyText(null); setKeyName(null); setClear({});
      router.refresh();
    } catch (e) { setErr(t((e as Error).message)); }
  });

  return (
    <form onSubmit={save} className="space-y-5">
      {env === "TEST" && <Banner tone="warning" title={t("Test environment")}>{t("Deliveries through this connection run in TEST mode: TEST_ONLY partner rules may be used. Do not mark the partner's production server as a test environment unless you intentionally test against it and accept the consequences.")}</Banner>}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={t("Connection name")} htmlFor="c-name" required error={tm(errors.name?.message)}><input id="c-name" className="input" {...register("name")} /></Field>
        <Field label={t("Environment")} htmlFor="c-env"><select id="c-env" className="input" {...register("environment")}><option value="PRODUCTION">{t("Production")}</option><option value="TEST">{t("Test")}</option></select></Field>
        <Field label={t("Host")} htmlFor="c-host" required error={tm(errors.host?.message)} hint={t("Must be listed in SFTP_ALLOWED_HOSTS on the server.")}><input id="c-host" className="input mono" {...register("host")} /></Field>
        <Field label={t("Port")} htmlFor="c-port" required error={tm(errors.port?.message) ?? (watch("port") ? undefined : t("Required — use the port confirmed by the partner. 22 is not assumed."))}><input id="c-port" className={`input mono ${watch("port") ? "" : "input-error"}`} inputMode="numeric" placeholder={t("Partner-confirmed port")} {...register("port")} /></Field>
        <Field label={t("Username")} htmlFor="c-user" required error={tm(errors.username?.message)} hint={t("The SFTP username does not determine the label of a release.")}><input id="c-user" className="input mono" {...register("username")} /></Field>
        <Field label={t("Remote root directory")} htmlFor="c-root" required error={tm(errors.remoteRoot?.message)}><input id="c-root" className="input mono" {...register("remoteRoot")} /></Field>
        <Field label={t("Authentication method")} htmlFor="c-auth" required error={auth ? undefined : t("Required")}>
          <select id="c-auth" className="input" {...register("authMethod")}><option value="">{t("Select…")}</option><option value="KEY">{t("Private key")}</option><option value="PASSWORD">{t("Password")}</option><option value="KEY_PASSWORD">{t("Private key + password")}</option></select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label={t("Connect timeout (s)")} htmlFor="c-ct"><input id="c-ct" type="number" className="input" {...register("connectTimeoutSec")} /></Field>
          <Field label={t("Upload timeout (s)")} htmlFor="c-ut"><input id="c-ut" type="number" className="input" {...register("uploadTimeoutSec")} /></Field>
          <Field label={t("Network retries")} htmlFor="c-mr"><input id="c-mr" type="number" className="input" {...register("maxRetries")} /></Field>
        </div>
      </div>

      <div className="rounded-lg border border-line p-4">
        <div className="mb-3 flex items-center gap-2 text-[13.5px] font-semibold"><KeyRound className="h-4 w-4 text-ink-2" />{t("Credentials (write-only)")}</div>
        <div className="grid gap-4 md:grid-cols-3">
          {(auth === "PASSWORD" || auth === "KEY_PASSWORD") && (
            <Field label={<>{t("Account password")} <Status v={clear.password ? "Will be removed" : conn?.credentials.password} /></>} htmlFor="c-pw">
              <input id="c-pw" type="password" autoComplete="new-password" className="input" placeholder={conn?.credentials.password === "Configured" ? t("Leave empty to keep") : ""} {...register("password")} />
              {conn?.credentials.password === "Configured" && <label className="mt-1 flex items-center gap-1.5 text-[12px] text-ink-2"><input type="checkbox" checked={!!clear.password} onChange={(e) => setClear((c) => ({ ...c, password: e.target.checked }))} />{t("Remove stored password")}</label>}
            </Field>
          )}
          {(auth === "KEY" || auth === "KEY_PASSWORD") && (
            <>
              <Field label={<>{t("Private key")} <Status v={clear.privateKey ? "Will be removed" : keyName ? `New: ${keyName}` : conn?.credentials.privateKey} /></>} hint={t("Any file name (including .dat). The format is detected from the content and validated on the server.")}>
                <label className="btn w-full cursor-pointer"><Upload className="h-4 w-4" />{t("Choose key file")}<input type="file" className="hidden" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > 64 * 1024) { setErr(t("The key file is too large.")); return; }
                  setKeyText(await f.text()); setKeyName(f.name); e.target.value = "";
                }} /></label>
                {conn?.privateKeyAlgorithm && <div className="hint">{t("Stored key type: {type}", { type: conn.privateKeyAlgorithm })}</div>}
                {conn?.credentials.privateKey === "Configured" && <label className="mt-1 flex items-center gap-1.5 text-[12px] text-ink-2"><input type="checkbox" checked={!!clear.privateKey} onChange={(e) => setClear((c) => ({ ...c, privateKey: e.target.checked }))} />{t("Remove stored key")}</label>}
              </Field>
              <Field label={<>{t("Key passphrase")} <Status v={clear.passphrase ? "Will be removed" : conn?.credentials.passphrase} /></>} htmlFor="c-pp" hint={t("Different from the account password. Leave empty if the key has none.")}>
                <input id="c-pp" type="password" autoComplete="new-password" className="input" placeholder={conn?.credentials.passphrase === "Configured" ? t("Leave empty to keep") : ""} {...register("passphrase")} />
                {conn?.credentials.passphrase === "Configured" && <label className="mt-1 flex items-center gap-1.5 text-[12px] text-ink-2"><input type="checkbox" checked={!!clear.passphrase} onChange={(e) => setClear((c) => ({ ...c, passphrase: e.target.checked }))} />{t("Remove stored passphrase")}</label>}
              </Field>
            </>
          )}
          {!auth && <div className="text-[13px] text-ink-2 md:col-span-3">{t("Select an authentication method first.")}</div>}
        </div>
      </div>
      {err && <Banner tone="error">{err}</Banner>}
      <button className="btn btn-primary" disabled={isSubmitting}>{isSubmitting ? t("Saving…") : conn ? t("Save connection") : t("Create connection")}</button>
    </form>
  );
}

function Status({ v }: { v?: string }) {
  const t = useT();
  if (!v) return null;
  const ok = v === "Configured" || v.startsWith("New:");
  return <span className={`ml-1 font-normal ${ok ? "text-success" : v === "Will be removed" ? "text-error" : "text-ink-3"}`}>({v.startsWith("New: ") ? t("New: {name}", { name: v.slice(5) }) : t(v)})</span>;
}

/** Host key verification workflow (test → compare with partner fingerprint → verify). */
export function HostKeyPanel({ conn, canManage }: { conn: ConnectionView; canManage: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const locale = useLocale();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<null | { ok: boolean; stage: string; observed: { algorithm: string; fingerprint: string } | null; error: { code: string; message: string } | null; report: { remoteRootExists: boolean; remoteRootListable: boolean; entryCount: number | null; note: string } | null }>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [partnerFp, setPartnerFp] = useState("");
  const [vErr, setVErr] = useState<string | null>(null);
  const observed = result?.observed ?? (conn.observedKeyFingerprint ? { algorithm: conn.observedKeyAlgorithm!, fingerprint: conn.observedKeyFingerprint } : null);
  const test = async () => {
    setTesting(true); setResult(null);
    try { setResult(await api(`/api/connections/${conn.id}/test`, { method: "POST" })); router.refresh(); } catch (e) { toast("error", t((e as Error).message)); } finally { setTesting(false); }
  };
  return (
    <div className="space-y-3">
      <KeyValues items={[
        [t("Host key"), conn.hostKeyFingerprint ? <span key="v" className="inline-flex items-center gap-1 text-success"><ShieldCheck className="h-4 w-4" />{t("Verified")}</span> : <span key="n" className="inline-flex items-center gap-1 text-error"><ShieldAlert className="h-4 w-4" />{t("Not verified — deliveries are blocked")}</span>],
        [t("Verified fingerprint"), conn.hostKeyFingerprint ? <span key="f" className="mono text-[12px]">{conn.hostKeyFingerprint} ({conn.hostKeyAlgorithm})</span> : null],
        [t("Last observed"), observed ? <span key="o" className="mono text-[12px]">{observed.fingerprint} ({observed.algorithm})</span> : null],
        [t("Last test"), conn.lastTestAt ? `${new Date(conn.lastTestAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC — ${conn.lastTestResult ? t(conn.lastTestResult) : conn.lastTestResult}` : t("Never")],
      ]} />
      {canManage && (
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={test} disabled={testing || conn.port === null}><Plug className="h-4 w-4" />{testing ? t("Testing…") : t("Test connection")}</button>
          {observed && !conn.hostKeyFingerprint && <button className="btn btn-primary" onClick={() => setVerifyOpen(true)}>{t("Verify host key…")}</button>}
          {conn.hostKeyFingerprint && <button className="btn btn-danger" onClick={async () => { await api(`/api/connections/${conn.id}/host-key`, { method: "DELETE" }); router.refresh(); }}>{t("Revoke trust")}</button>}
        </div>
      )}
      {conn.port === null && <div className="text-[12.5px] text-error">{t("Set the partner-confirmed port before testing.")}</div>}
      <div className="text-[12.5px] text-ink-2">{t("The test is executed by the worker. Without a verified host key it only reads the server's key (no login). With a verified key it logs in and checks the remote directory. It never uploads, renames or deletes anything.")}</div>
      {result && (result.ok ? (
        result.stage === "host_key"
          ? <Banner tone="warning" title={t("Server host key received — not trusted yet")}>{t("Compare this fingerprint with the one provided by the partner through an independent channel:")} <span className="mono">{result.observed?.fingerprint}</span> ({result.observed?.algorithm})</Banner>
          : <Banner tone="success" title={t("Connected and authenticated")}>{result.report?.remoteRootExists ? (result.report?.remoteRootListable ? t("Remote directory exists, {count} entries.", { count: String(result.report.entryCount) }) : t("Remote directory exists.")) : t("Remote directory was not found.")} {result.report?.note ? t(result.report.note) : null}</Banner>
      ) : <Banner tone="error" title={result.error?.code ?? t("Failed")}>{result.error?.message ? t(result.error.message) : null}</Banner>)}
      <Modal open={verifyOpen} onOpenChange={setVerifyOpen} title={t("Verify server host key")} width={560}
        footer={<><button className="btn" onClick={() => setVerifyOpen(false)}>{t("Cancel")}</button><button className="btn btn-primary" disabled={!partnerFp.trim()} onClick={async () => {
          setVErr(null);
          try { await api(`/api/connections/${conn.id}/host-key`, { body: { fingerprint: observed!.fingerprint, algorithm: observed!.algorithm, partnerProvidedFingerprint: partnerFp.trim() } }); setVerifyOpen(false); toast("success", t("Host key verified and saved.")); router.refresh(); } catch (e) { setVErr(t((e as Error).message)); }
        }}>{t("Trust this server")}</button></>}>
        <div className="space-y-3 text-[13.5px]">
          <div><div className="label">{t("Fingerprint presented by the server")}</div><div className="mono rounded-md bg-subtle px-2 py-1.5 text-[12.5px]">{observed?.fingerprint} ({observed?.algorithm})</div></div>
          <Field label={t("Fingerprint provided by the partner")} htmlFor="pfp" hint={t("Paste the SHA-256 fingerprint you received from Zvonko Digital (email, ticket or phone). It must match exactly.")}><input id="pfp" className="input mono" value={partnerFp} onChange={(e) => setPartnerFp(e.target.value)} placeholder="SHA256:…" /></Field>
          {partnerFp && observed && (partnerFp.trim() === observed.fingerprint ? <div className="text-success">{t("Fingerprints match.")}</div> : <div className="text-error">{t("Fingerprints do NOT match. Do not trust this server.")}</div>)}
          {vErr && <div className="text-error">{vErr}</div>}
        </div>
      </Modal>
    </div>
  );
}

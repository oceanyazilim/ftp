import { useEffect, useState } from "react";
import { api, errorText } from "../api";
import { Badge, Field, Modal, PageHeader, useConfirm, useToast } from "../components/ui";
import { fmtDate, RULE_LABELS, t } from "../i18n";
import type { AppInfo, ConnSettings, Rule, RulesView, SecretKind, SecretStatus, SettingsView, TestOutcome } from "../types";

export default function Settings({ info, section }: { info: AppInfo | null; section?: string }) {
  const [sv, setSv] = useState<SettingsView | null>(null);
  const [form, setForm] = useState<ConnSettings | null>(null);
  const toast = useToast();

  const load = () =>
    api
      .getSettings()
      .then((s) => {
        setSv(s);
        setForm(s.settings);
      })
      .catch((e) => toast("error", errorText(e)));
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    if (section && sv) setTimeout(() => document.getElementById(section)?.scrollIntoView({ behavior: "smooth" }), 100);
  }, [section, !!sv]);

  if (!sv || !form) return <p className="p-6 text-ink-400">{t("common.loading")}</p>;
  const dirty = JSON.stringify(form) !== JSON.stringify(sv.settings);

  const saveConn = async () => {
    try {
      await api.saveSettings(form);
      toast("ok", t("common.saved"));
      load();
    } catch (e) {
      toast("error", errorText(e));
    }
  };

  const auth = form.authMethod;
  return (
    <div>
      <PageHeader title={t("settings.title")} />
      <div className="flex max-w-5xl flex-col gap-5 p-6">
        {sv.envHasSecrets && <EnvBanner sv={sv} reload={load} />}

        <section className="card">
          <div className="card-h">{t("settings.connection")}</div>
          <div className="grid grid-cols-3 gap-4 p-4">
            <Field label="Sunucu adı">
              <input className="input mono" value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} placeholder="sftp.example.com" />
            </Field>
            <Field label="Port" hint="Size verilen portu girin; 22 varsayılmaz.">
              <input
                className="input mono"
                inputMode="numeric"
                value={form.port ?? ""}
                onChange={(e) => setForm({ ...form, port: e.target.value ? Number(e.target.value.replace(/\D/g, "")) || null : null })}
              />
            </Field>
            <Field label="Kullanıcı adı" hint="Bağlantı kullanıcısıdır; yayının label adı değildir.">
              <input className="input mono" value={form.user} onChange={(e) => setForm({ ...form, user: e.target.value })} />
            </Field>
            <Field label="Uzak yükleme dizini">
              <input className="input mono" value={form.root} onChange={(e) => setForm({ ...form, root: e.target.value })} placeholder="/upload" />
            </Field>
            <Field label="Kimlik doğrulama yöntemi">
              <select className="input" value={auth ?? ""} onChange={(e) => setForm({ ...form, authMethod: (e.target.value || null) as ConnSettings["authMethod"] })}>
                <option value="">— seçin —</option>
                <option value="key">Yalnızca özel anahtar</option>
                <option value="password">Yalnızca hesap parolası</option>
                <option value="key+password">Özel anahtar + hesap parolası</option>
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Zaman aşımı (sn)">
                <input className="input" type="number" min={5} max={300} value={form.timeoutSecs} onChange={(e) => setForm({ ...form, timeoutSecs: Number(e.target.value) })} />
              </Field>
              <Field label="Tekrar deneme">
                <input className="input" type="number" min={0} max={10} value={form.maxRetries} onChange={(e) => setForm({ ...form, maxRetries: Number(e.target.value) })} />
              </Field>
            </div>
          </div>
          <div className="flex items-center gap-3 border-t border-ink-800 px-4 py-2.5">
            <button className="btn btn-primary" disabled={!dirty} onClick={saveConn}>
              {t("common.save")}
            </button>
            <span className="text-xs text-ink-400">Yalnızca SFTP (SSH) kullanılır; şifresiz FTP'ye hiçbir durumda geçilmez.</span>
            {sv.envFile && (
              <button
                className="btn btn-ghost btn-sm ml-auto"
                onClick={() =>
                  api
                    .reloadEnvFile(true)
                    .then(() => {
                      toast("ok", ".env.local yeniden okundu.");
                      load();
                    })
                    .catch((e) => toast("error", errorText(e)))
                }
              >
                .env.local'dan yeniden yükle
              </button>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card-h">{t("settings.credentials")}</div>
          <div className="flex flex-col gap-5 p-4">
            {(auth === "key" || auth === "key+password") && <KeyBlock sv={sv} reload={load} />}
            {(auth === "key" || auth === "key+password") && (
              <SecretBlock kind="key_passphrase" title="Anahtar parolası (passphrase)" hint="Anahtar dosyası parolalıysa. Sunucu hesap parolasından farklıdır." status={sv.keyPassphrase} reload={load} disabled={dirty} />
            )}
            {(auth === "password" || auth === "key+password") && (
              <SecretBlock kind="account_password" title="Sunucu hesap parolası" status={sv.accountPassword} reload={load} disabled={dirty} />
            )}
            {!auth && <p className="text-sm text-ink-400">Önce kimlik doğrulama yöntemini seçip kaydedin.</p>}
            {dirty && <p className="text-xs text-amber-300">Parola kaydetmeden önce bağlantı ayarlarını kaydedin (parolalar hesap + sunucu + porta bağlanır).</p>}
          </div>
        </section>

        <HostKeySection sv={sv} reload={load} disabled={dirty} />
        <RulesSection />
        <BackupSection info={info} />
        <section className="card">
          <div className="card-h">{t("settings.privacy")}</div>
          <ul className="list-disc space-y-1 py-3 pr-4 pl-8 text-xs text-ink-300">
            <li>Katalog ve ayarlar bu bilgisayarda, kullanıcıya özel uygulama veri klasöründe tutulur: <span className="mono">{info?.dataDir}</span></li>
            <li>
              <b>SQLite veritabanı şifreli değildir</b>; Windows kullanıcı hesabınızın dosya izinleriyle korunur. Bilgisayarınıza erişimi olan biri katalog verilerini okuyabilir. Parolalar ve anahtar parolaları
              veritabanında tutulmaz.
            </li>
            <li>“Bu cihazda güvenli sakla” seçilen parolalar Windows Credential Manager'da tutulur. Kasa kullanılamazsa düz metne düşülmez, işlem hata verir.</li>
            <li>Özel anahtar dosyası kopyalanmaz; yalnızca yolu saklanır, içeriği arayüze, loglara, Excel'e veya pakete girmez.</li>
            <li>.env.local düz metin bir dosyadır; içindeki parolaları güvenli kasaya taşıyıp dosyadan silmeniz önerilir.</li>
            <li>Uygulama çalışırken yalnızca sizin başlattığınız SFTP bağlantıları yapılır. Güncelleme kontrolü, telemetri, analiz veya uzaktan hata raporlama yoktur.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

function secretBadge(s: SecretStatus) {
  const c = s === "stored" ? "green" : s === "session" ? "blue" : s === "env_file" ? "amber" : s === "store_unavailable" ? "red" : "gray";
  return <Badge color={c}>{t(`secret.${s}`)}</Badge>;
}

function EnvBanner({ sv, reload }: { sv: SettingsView; reload: () => void }) {
  const toast = useToast();
  const { confirm, node } = useConfirm();
  const move = async (blank: boolean) => {
    if (blank && !(await confirm(".env.local içindeki parola satırlarının değeri silinecek (diğer satırlar korunur). Parolalar önce Windows Credential Manager'a taşınır. Devam edilsin mi?"))) return;
    try {
      const n = await api.moveEnvSecrets(blank);
      toast("ok", `${n} gizli değer güvenli kasaya taşındı${blank ? " ve dosyadan silindi" : ""}.`);
      reload();
    } catch (e) {
      toast("error", errorText(e));
    }
  };
  return (
    <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 p-4 text-sm">
      {node}
      <div className="mb-1 font-semibold text-amber-200">Parolalar .env.local dosyasından düz metin olarak okunuyor</div>
      <p className="mb-3 text-xs text-amber-100/80">
        Dosya: <span className="mono">{sv.envFile}</span>. Bu dosyayı okuyabilen herkes parolaları görebilir. Parolaları Windows Credential Manager'a taşıyıp dosyadan silmeniz önerilir.
      </p>
      <div className="flex gap-2">
        <button className="btn btn-primary btn-sm" onClick={() => move(true)}>
          Güvenli kasaya taşı ve dosyadan sil
        </button>
        <button className="btn btn-sm" onClick={() => move(false)}>
          Yalnızca kasaya kopyala
        </button>
      </div>
    </div>
  );
}

function KeyBlock({ sv, reload }: { sv: SettingsView; reload: () => void }) {
  const toast = useToast();
  const k = sv.key;
  const tone = k.status === "ok" ? "green" : k.status === "not_selected" ? "gray" : k.status === "passphrase_needed" ? "amber" : "red";
  const label: Record<string, string> = {
    ok: `Okunabildi (${k.algorithm ?? ""})`,
    missing: "Dosya bulunamadı — taşınmış olabilir, yeniden seçin",
    passphrase_needed: "Anahtar parolalı — anahtar parolasını girin",
    passphrase_wrong: "Anahtar parolası yanlış",
    unsupported: "Desteklenmeyen anahtar biçimi",
    not_selected: "Seçilmedi",
  };
  return (
    <div>
      <div className="label">Özel anahtar dosyası (OpenSSH; uzantıdan bağımsız, ör. lost_label.dat)</div>
      <div className="flex items-center gap-2">
        <div className="mono min-w-0 flex-1 truncate rounded-md border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-xs">{k.fileName ?? <span className="text-ink-400">Seçilmedi</span>}</div>
        <button
          className="btn"
          onClick={() =>
            api
              .pickKeyFile()
              .then((ok) => ok && reload())
              .catch((e) => toast("error", errorText(e)))
          }
        >
          {k.selected ? "Değiştir" : "Dosya seç"}
        </button>
        {k.selected && (
          <button className="btn btn-ghost" onClick={() => api.clearKeyFile().then(reload)}>
            {t("common.remove")}
          </button>
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <Badge color={tone}>{label[k.status]}</Badge>
        {k.message && k.status !== "ok" && <span className="text-xs text-ink-400">{k.message}</span>}
      </div>
      <p className="hint">Dosya kopyalanmaz; yalnızca yolu bu cihazda saklanır. Anahtar içeriği hiçbir zaman arayüze gönderilmez.</p>
    </div>
  );
}

function SecretBlock({ kind, title, hint, status, reload, disabled }: { kind: SecretKind; title: string; hint?: string; status: SecretStatus; reload: () => void; disabled?: boolean }) {
  const [v, setV] = useState("");
  const [persist, setPersist] = useState(true);
  const toast = useToast();
  const save = async () => {
    try {
      await api.setSecret(kind, v, persist);
      setV("");
      toast("ok", persist ? "Güvenli kasaya kaydedildi." : "Bu oturum için kullanılacak.");
      reload();
    } catch (e) {
      toast("error", errorText(e));
    }
  };
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <span className="label mb-0">{title}</span>
        {secretBadge(status)}
      </div>
      <div className="flex items-center gap-2">
        <input type="password" autoComplete="off" className="input max-w-sm" value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} placeholder={status === "missing" ? "Girin" : "Değiştirmek için yeni değer"} />
        <select className="input w-56" value={persist ? "1" : "0"} onChange={(e) => setPersist(e.target.value === "1")} disabled={disabled}>
          <option value="1">Bu cihazda güvenli sakla</option>
          <option value="0">Yalnızca bu oturum için kullan</option>
        </select>
        <button className="btn btn-primary" disabled={!v || disabled} onClick={save}>
          {t("common.save")}
        </button>
        {(status === "stored" || status === "session") && (
          <button className="btn btn-ghost" disabled={disabled} onClick={() => api.clearSecret(kind).then(reload).catch((e) => toast("error", errorText(e)))}>
            Sil
          </button>
        )}
      </div>
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

function HostKeySection({ sv, reload, disabled }: { sv: SettingsView; reload: () => void; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<TestOutcome | null>(null);
  const [trustOpen, setTrustOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const toast = useToast();
  const { confirm, node } = useConfirm();

  const test = async () => {
    setBusy(true);
    setOut(null);
    try {
      const r = await api.testConnection();
      setOut(r);
      if (r.unknownHostKey) setTrustOpen(true);
      reload();
    } catch (e) {
      toast("error", errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const pending = out?.unknownHostKey ?? sv.pendingHostKey;
  return (
    <section className="card">
      {node}
      <div className="card-h">{t("settings.hostKey")}</div>
      <div className="p-4 text-sm">
        {sv.hostKey ? (
          <div className="mb-3">
            <Badge color="green">Güvenilir olarak kayıtlı</Badge>
            <div className="mono mt-1.5 text-xs break-all">{sv.hostKey.fingerprint}</div>
            <div className="text-xs text-ink-400">
              {sv.hostKey.algorithm} · {sv.hostKey.host}:{sv.hostKey.port} · {fmtDate(sv.hostKey.trustedAt)}
            </div>
          </div>
        ) : (
          <p className="mb-3 text-xs text-ink-400">Bu sunucu + port için kayıtlı güven yok. İlk bağlantıda sunucunun SHA-256 parmak izi gösterilir; partnerden teyit ederek kaydedin.</p>
        )}
        {sv.expectedFingerprint && (
          <p className="mb-3 text-xs text-ink-300">
            .env.local'da beklenen parmak izi: <span className="mono">{sv.expectedFingerprint}</span>
          </p>
        )}
        <div className="flex items-center gap-2">
          <button className="btn btn-primary" disabled={busy || disabled} onClick={test}>
            {busy ? "Bağlanılıyor…" : t("settings.test")}
          </button>
          {sv.hostKey && (
            <button
              className="btn btn-ghost"
              onClick={async () => {
                if (await confirm("Kayıtlı sunucu kimliği silinsin mi? Sonraki bağlantıda parmak izini yeniden teyit etmeniz gerekir.", true)) api.forgetHostKey().then(reload);
              }}
            >
              Güven kaydını sil
            </button>
          )}
          <span className="text-xs text-ink-400">Test dosya yüklemez, silmez veya yeniden adlandırmaz.</span>
        </div>

        {out && !out.unknownHostKey && (
          <div className={`mt-3 rounded border p-3 text-xs ${out.ok ? "border-emerald-800 bg-emerald-950/30" : "border-red-900 bg-red-950/40"}`}>
            {out.ok && out.report ? (
              <>
                <div className="font-semibold text-emerald-200">Bağlantı ve kimlik doğrulama başarılı.</div>
                <div className="mt-1 text-ink-200">
                  Uzak dizin: {out.report.remoteRootExists ? (out.report.remoteRootListable ? `listelenebiliyor (${out.report.entryCount ?? 0} öğe)` : "var ama listelenemiyor") : "BULUNAMADI"}
                </div>
                <div className="mt-1 text-amber-200">{out.report.note}</div>
              </>
            ) : (
              <div className="text-red-200">{out.error?.message}</div>
            )}
          </div>
        )}

        {trustOpen && pending && (
          <Modal title="Sunucu kimliğini teyit edin" onClose={() => setTrustOpen(false)}>
            <p className="mb-2 text-sm">Sunucu ilk kez görülüyor. Bu parmak izini partnerden (Zvonko Digital) aldığınız değerle karşılaştırın:</p>
            <div className="mono mb-1 rounded bg-ink-850 px-2 py-2 text-xs break-all">{pending.fingerprint}</div>
            <div className="mb-3 text-xs text-ink-400">Algoritma: {pending.algorithm}</div>
            {out?.expectedFingerprintMatch === true && <p className="mb-2 text-xs text-emerald-300">✓ .env.local'daki beklenen parmak iziyle eşleşiyor.</p>}
            {out?.expectedFingerprintMatch === false && <p className="mb-2 text-xs text-red-300">✕ .env.local'daki beklenen parmak iziyle EŞLEŞMİYOR. Güvenmeyin.</p>}
            <label className="mb-4 flex items-start gap-2 text-sm">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>Parmak izini partnerden teyit ettim; bu sunucuya güveniyorum.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button className="btn" onClick={() => setTrustOpen(false)}>
                {t("common.cancel")}
              </button>
              <button
                className="btn btn-primary"
                disabled={!confirmed || out?.expectedFingerprintMatch === false}
                onClick={async () => {
                  try {
                    await api.trustHostKey(pending.fingerprint);
                    toast("ok", "Sunucu kimliği kaydedildi. Bağlantıyı yeniden test edebilirsiniz.");
                    setTrustOpen(false);
                    setConfirmed(false);
                    reload();
                  } catch (e) {
                    toast("error", errorText(e));
                  }
                }}
              >
                Güven ve kaydet
              </button>
            </div>
          </Modal>
        )}
      </div>
    </section>
  );
}

function RulesSection() {
  const [rv, setRv] = useState<RulesView | null>(null);
  const [edit, setEdit] = useState<Record<string, Rule>>({});
  const toast = useToast();
  const load = () => api.getRules().then((r) => {
    setRv(r);
    setEdit({});
  });
  useEffect(() => {
    load();
  }, []);
  if (!rv) return null;
  const order = Object.keys(RULE_LABELS);
  const rules = [...rv.rules].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));

  const save = async (r: Rule) => {
    try {
      await api.saveRule(r);
      toast("ok", "Kural kaydedildi.");
      load();
    } catch (e) {
      toast("error", errorText(e));
    }
  };

  return (
    <section id="rules" className="card">
      <div className="card-h flex items-center justify-between">
        <span>{t("settings.rules")}</span>
        <button className="btn btn-sm" onClick={() => api.importRulesFile().then((n) => { if (n) { toast("ok", `${n} kural içe aktarıldı.`); load(); } }).catch((e) => toast("error", errorText(e)))}>
          partner-rules.toml içe aktar
        </button>
      </div>
      <div className="p-4">
        <p className="mb-3 text-xs text-ink-400">
          Kesin profil kuralları sabittir: Excel + SFTP, WAV, 1400×1400 JPG, hak payı %100, enstrümantalde söz yazarı yok, dünya geneli için WW, katalog kodu ≤ 10 karakter. Aşağıdaki kurallar partnerden teyit edilmeden canlı
          teslimatta kullanılmaz. Gizli bağlantı bilgileri burada tutulmaz.
        </p>
        {rv.stalePackages > 0 && (
          <p className="mb-3 rounded border border-amber-800 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
            {rv.stalePackages} hazırlanmış paket eski kurallarla oluşturuldu; gönderilmeden önce yeniden hazırlanmalı (taslaklar ve yayın verileri etkilenmez).
          </p>
        )}
        <div className="flex flex-col divide-y divide-ink-800">
          {rules.map((r0) => {
            const r = edit[r0.key] ?? r0;
            const L = RULE_LABELS[r.key];
            const changed = !!edit[r0.key] && JSON.stringify(edit[r0.key]) !== JSON.stringify(r0);
            const set = (p: Partial<Rule>) => setEdit((x) => ({ ...x, [r.key]: { ...r, ...p } }));
            return (
              <div key={r.key} className="grid grid-cols-12 items-start gap-3 py-3">
                <div className="col-span-4">
                  <div className="text-sm font-medium">{L?.title ?? r.key}</div>
                  <div className="text-xs text-ink-400">{L?.help}</div>
                  <div className="text-xs text-ink-500">Etkisi: {L?.impact}</div>
                </div>
                <div className="col-span-4">
                  <input className="input mono text-xs" value={r.value ?? ""} placeholder={L?.example ? `ör. ${L.example}` : ""} onChange={(e) => set({ value: e.target.value })} disabled={r.status === "not_applicable"} />
                  <input className="input mt-1.5 text-xs" value={r.note} placeholder="Not (hassas bilgi yazmayın)" onChange={(e) => set({ note: e.target.value })} />
                </div>
                <div className="col-span-3 flex flex-col gap-1.5">
                  <select className="input text-xs" value={r.status} onChange={(e) => set({ status: e.target.value as Rule["status"] })}>
                    <option value="unconfirmed">{t("rule.unconfirmed")}</option>
                    <option value="confirmed">{t("rule.confirmed")}</option>
                    <option value="not_applicable">{t("rule.not_applicable")}</option>
                  </select>
                  <select className="input text-xs" value={r.source} onChange={(e) => set({ source: e.target.value as Rule["source"] })}>
                    <option value="manual">{t("rule.source.manual")}</option>
                    <option value="partner_message">{t("rule.source.partner_message")}</option>
                    <option value="user_confirmation">{t("rule.source.user_confirmation")}</option>
                  </select>
                </div>
                <div className="col-span-1 flex flex-col items-end gap-1.5">
                  {r0.status === "confirmed" ? (
                    <Badge color={r0.source === "partner_message" ? "green" : "blue"} title={r0.confirmedAt ?? ""}>
                      {r0.source === "partner_message" ? "✓ partner" : "kullanıcı"}
                    </Badge>
                  ) : r0.status === "not_applicable" ? (
                    <Badge>{t("rule.not_applicable")}</Badge>
                  ) : (
                    <Badge color="amber">bekliyor</Badge>
                  )}
                  {changed && (
                    <button className="btn btn-primary btn-sm" onClick={() => save(r)}>
                      {t("common.save")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-ink-400">
          Kural değişiklikleri yayın taslaklarını değiştirmez. Önceden hazırlanmış paketler eski kural parmak izini taşır ve gönderilmeden önce yeniden hazırlanmaları istenir. Partner teyidi olmayan
          “kullanıcı teyidi” kuralları mavi, partner mesajıyla teyit edilenler yeşil gösterilir.
        </p>
      </div>
    </section>
  );
}

function BackupSection({ info }: { info: AppInfo | null }) {
  const [media, setMedia] = useState(false);
  const toast = useToast();
  const { confirm, node } = useConfirm();
  return (
    <section className="card">
      {node}
      <div className="card-h">{t("settings.backup")}</div>
      <div className="flex flex-col gap-3 p-4 text-sm">
        <div className="flex items-center gap-3">
          <button
            className="btn"
            onClick={() =>
              api
                .backupCreate(media)
                .then((p) => p && toast("ok", `Yedek oluşturuldu: ${p}`))
                .catch((e) => toast("error", errorText(e)))
            }
          >
            Yedek oluştur…
          </button>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={media} onChange={(e) => setMedia(e.target.checked)} /> Kaynak medyayı (WAV, kapak) dahil et
          </label>
        </div>
        <p className="text-xs text-ink-400">Yedek: katalog, ayarlar ve partner kuralları. Anahtarlar, parolalar ve anahtar dosyası yolu her zaman hariçtir. Şema sürümü: {info?.schemaVersion}.</p>
        <div className="flex items-center gap-3">
          <button
            className="btn"
            onClick={async () => {
              if (!(await confirm("Yedekten geri yüklenecek. Mevcut veritabanının bir kopyası önce otomatik olarak alınır. Devam edilsin mi?"))) return;
              api
                .backupRestore()
                .then((m) => {
                  if (m) {
                    toast("ok", m);
                    setTimeout(() => window.location.reload(), 1200);
                  }
                })
                .catch((e) => toast("error", errorText(e)));
            }}
          >
            Yedekten geri yükle…
          </button>
          <button
            className="btn"
            onClick={() =>
              api
                .diagnosticsExport()
                .then((p) => p && toast("ok", `Tanılama dosyası: ${p}`))
                .catch((e) => toast("error", errorText(e)))
            }
          >
            Tanılama dosyası üret…
          </button>
        </div>
        <p className="text-xs text-ink-400">Tanılama çıktısı yalnızca seçtiğiniz klasöre yerel dosya olarak yazılır; parola, anahtar ve kimlik bilgisi içermez, hiçbir yere gönderilmez.</p>
      </div>
    </section>
  );
}

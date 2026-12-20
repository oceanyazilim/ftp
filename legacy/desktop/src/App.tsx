import { useEffect, useState } from "react";
import { api, onDeliveryChanged } from "./api";
import { ToastProvider } from "./components/ui";
import { t, type MsgKey } from "./i18n";
import Releases from "./pages/Releases";
import ReleaseEditor from "./pages/ReleaseEditor";
import Queue from "./pages/Queue";
import History from "./pages/History";
import Settings from "./pages/Settings";
import type { AppInfo, Reference } from "./types";

export type View =
  | { name: "releases" }
  | { name: "editor"; id: string | null; tab?: string }
  | { name: "queue" }
  | { name: "history" }
  | { name: "settings"; section?: string };

const NAV: { key: View["name"] | "new"; label: MsgKey; icon: string }[] = [
  { key: "releases", label: "nav.releases", icon: "▤" },
  { key: "new", label: "nav.new", icon: "＋" },
  { key: "queue", label: "nav.queue", icon: "⇅" },
  { key: "history", label: "nav.history", icon: "◷" },
  { key: "settings", label: "nav.settings", icon: "⚙" },
];

export default function App() {
  const [view, setView] = useState<View>({ name: "releases" });
  const [editorKey, setEditorKey] = useState(0);
  const [ref, setRef] = useState<Reference | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [activeCount, setActiveCount] = useState(0);

  useEffect(() => {
    api.reference().then(setRef);
    api.appInfo().then(setInfo);
  }, []);

  useEffect(() => {
    const refresh = () =>
      api
        .listDeliveries("queue")
        .then((d) => setActiveCount(d.filter((x) => x.status === "queued" || x.status === "uploading").length))
        .catch(() => {});
    refresh();
    const un = onDeliveryChanged(refresh);
    return () => {
      un.then((f) => f());
    };
  }, []);

  const go = (v: View) => {
    if (v.name === "editor" && v.id === null) setEditorKey((k) => k + 1);
    setView(v);
  };

  const active = view.name === "editor" && view.id === null ? "new" : view.name;

  return (
    <ToastProvider>
      <div className="flex h-full">
        <aside className="flex w-56 shrink-0 flex-col border-r border-ink-800 bg-ink-900">
          <div className="flex items-center gap-2 px-4 py-4">
            <div className="flex h-7 w-7 items-center justify-center rounded bg-accent-strong text-sm font-bold text-ink-950">OD</div>
            <span className="font-semibold">{t("app.name")}</span>
          </div>
          <nav className="flex flex-1 flex-col gap-0.5 px-2">
            {NAV.map((n) => (
              <button
                key={n.key}
                onClick={() => go(n.key === "new" ? { name: "editor", id: null } : ({ name: n.key } as View))}
                className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm ${
                  active === n.key ? "bg-ink-800 text-ink-100" : "text-ink-300 hover:bg-ink-850 hover:text-ink-100"
                }`}
              >
                <span className="w-4 text-center text-ink-400">{n.icon}</span>
                <span className="flex-1">{t(n.label)}</span>
                {n.key === "queue" && activeCount > 0 && (
                  <span className="rounded bg-sky-500/20 px-1.5 text-[11px] text-sky-300">{activeCount}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="border-t border-ink-800 px-4 py-3 text-[11px] leading-4 text-ink-400">
            <div>{t("nav.localOnly")}</div>
            {info && <div className="mt-0.5">v{info.version}</div>}
          </div>
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto">
          {view.name === "releases" && <Releases go={go} />}
          {view.name === "editor" && ref && (
            <ReleaseEditor key={view.id ?? `new-${editorKey}`} id={view.id} initialTab={view.tab} refData={ref} go={go} />
          )}
          {view.name === "queue" && <Queue go={go} />}
          {view.name === "history" && <History go={go} />}
          {view.name === "settings" && <Settings info={info} section={view.section} />}
        </main>
      </div>
    </ToastProvider>
  );
}

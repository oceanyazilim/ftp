"use client";
import { Pause, Play } from "lucide-react";
import { useRef, useState } from "react";
import { useT } from "@/components/shell/I18n";

/** Streams from the authorized private endpoint (HTTP Range); the audio is loaded only on demand. */
export function AudioPreview({ src }: { src: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const t = useT();
  return (
    <span className="inline-flex items-center">
      {loaded && <audio ref={ref} src={src} preload="none" onEnded={() => setPlaying(false)} onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} />}
      <button
        type="button"
        className="btn btn-sm btn-icon"
        aria-label={playing ? t("Pause preview") : t("Play preview")}
        onClick={() => {
          if (!loaded) {
            setLoaded(true);
            setTimeout(() => void ref.current?.play(), 0);
            return;
          }
          if (ref.current?.paused) void ref.current.play();
          else ref.current?.pause();
        }}
      >
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
      </button>
    </span>
  );
}

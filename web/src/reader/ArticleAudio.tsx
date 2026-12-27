import { useEffect, useRef, useState } from "react";
import { REFERRER_POLICY } from "@think/shared";
import type { MediaControl } from "./ArticleVideo";
import { claimMediaSession, tellPosition } from "./media-session";
import { t } from "../i18n";
import { Segmented } from "../ui/Segmented";

const RATES = [1, 1.25, 1.5, 2] as const;

/**
 * A podcast episode's audio, played from where the podcast keeps it (never stored here): the browser's own player,
 * loading nothing until played, with speeds to choose. It says where it is as it plays, as the video does. Once
 * played, the phone's lock screen shows it and its buttons control it (the browser plays on with the screen off).
 */
/** sets where the audio is; nothing is loaded before it is played (preload none), so again once the browser knows it */
function setTime(el: HTMLAudioElement, seconds: number) {
  if (el.readyState < HTMLMediaElement.HAVE_METADATA) {
    el.addEventListener("loadedmetadata", () => { el.currentTime = seconds; }, { once: true });
  }
  el.currentTime = seconds;
}

export function ArticleAudio({ src, title, podcast, control, resumeAt = 0, onTime, onStop }: {
  src: string;
  title: string;
  /** who it is from, as the lock screen says it */
  podcast: string;
  control: { current: MediaControl | null };
  /** where it was stopped last time: played from there, unless sent somewhere first */
  resumeAt?: number;
  /** where the audio is, in seconds: as it plays, and at once when sent somewhere; with its length once known */
  onTime(seconds: number, duration?: number): void;
  /** paused, or played to the end */
  onStop?(): void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [rate, setRate] = useState<number>(1);
  const release = useRef<(() => void) | null>(null);
  const onTimeNow = useRef(onTime);
  onTimeNow.current = onTime;
  const resume = useRef(resumeAt);
  useEffect(() => { resume.current = resumeAt; }, [resumeAt]);
  // the episode played last is the one the lock screen speaks to; it lets go when the article is left
  useEffect(() => () => { release.current?.(); release.current = null; }, []);
  const onPlay = (el: HTMLAudioElement) => {
    // the browser's own play button, the first time: on from where it was left
    if (resume.current > 0 && el.currentTime < 1) setTime(el, resume.current);
    resume.current = 0;
    release.current?.();
    release.current = claimMediaSession(el, { title: title.trim() || "Podcast", artist: podcast }, (s) => onTimeNow.current(s));
    tellPosition(el);
  };

  control.current = {
    seek(seconds) {
      const el = audio.current;
      if (!el) return;
      resume.current = 0;
      setTime(el, seconds);
      onTime(seconds, el.duration);
      void el.play()?.catch(() => { /* the browser would not play yet: the reader presses play */ });
    },
  };

  useEffect(() => {
    if (audio.current) audio.current.playbackRate = rate;
  }, [rate]);

  // some hosts (RSS.com's CDN) refuse a browser that says nowhere it came from, and an audio element cannot set this
  // for itself: while an episode is open the page says which site it is, never which article. Taking the tag away
  // would not undo it, a page keeps the last policy it was told, so it says the usual one on the way out.
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "origin";
    document.head.append(meta);
    return () => {
      meta.content = REFERRER_POLICY;
      meta.remove();
    };
  }, []);

  return (
    <div className="article-audio">
      <audio ref={audio} src={src} preload="none" controls aria-label={title.trim() || t("reader.audio")}
        onPlay={(e) => onPlay(e.currentTarget)}
        onTimeUpdate={(e) => { onTime(e.currentTarget.currentTime, e.currentTarget.duration); tellPosition(e.currentTarget); }}
        onPause={() => onStop?.()}
        onEnded={(e) => { onTime(e.currentTarget.duration, e.currentTarget.duration); onStop?.(); }}
        onDurationChange={(e) => tellPosition(e.currentTarget)}
        onRateChange={(e) => { setRate(e.currentTarget.playbackRate); tellPosition(e.currentTarget); }} />
      <Segmented className="article-audio-rates" role="group" aria-label={t("reader.speed")}>
        {RATES.map((r) => (
          <button key={r} type="button" aria-pressed={rate === r} aria-label={t("reader.speedOf", { rate: r })}
            onClick={() => setRate(r)}>{r}×</button>
        ))}
      </Segmented>
    </div>
  );
}

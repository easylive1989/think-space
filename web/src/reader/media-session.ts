import icon from "../icons/apple-touch-icon.png";

/** how far the lock screen's buttons go, in seconds, as podcast apps do */
const SEEK_BACK = 15;
const SEEK_FORWARD = 30;

const ACTIONS = ["play", "pause", "seekbackward", "seekforward", "seekto"] as const;

/** what the phone shows of an episode on its lock screen and in its media controls */
export interface EpisodeInfo {
  title: string;
  /** the podcast's site, for want of its name */
  artist: string;
}

const sessionOf = (): MediaSession | undefined =>
  typeof navigator !== "undefined" && "mediaSession" in navigator ? navigator.mediaSession : undefined;

/**
 * Makes `audio` the one the phone's lock screen and media controls speak to: the episode's name, the site's icon,
 * back 15 seconds, forward 30, and the bar. The browser keeps playing it with the screen off by itself; this is what
 * the reader sees and presses then. Returns what lets go again. Nothing happens in a browser without media sessions.
 */
export function claimMediaSession(audio: HTMLAudioElement, info: EpisodeInfo, onSeek: (seconds: number) => void): () => void {
  const session = sessionOf();
  if (!session) return () => {};
  const seek = (seconds: number) => {
    const end = Number.isFinite(audio.duration) ? audio.duration : Infinity;
    audio.currentTime = Math.max(0, Math.min(end, seconds));
    onSeek(audio.currentTime);
    tellPosition(audio);
  };
  const handlers: Record<(typeof ACTIONS)[number], MediaSessionActionHandler> = {
    play: () => { void audio.play()?.catch(() => {}); },
    pause: () => audio.pause(),
    seekbackward: (d) => seek(audio.currentTime - (d.seekOffset ?? SEEK_BACK)),
    seekforward: (d) => seek(audio.currentTime + (d.seekOffset ?? SEEK_FORWARD)),
    seekto: (d) => { if (typeof d.seekTime === "number") seek(d.seekTime); },
  };
  session.metadata = new MediaMetadata({
    title: info.title, artist: info.artist,
    artwork: [{ src: new URL(icon, location.href).href, sizes: "180x180", type: "image/png" }],
  });
  const handle = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try { session.setActionHandler(action, handler); } catch { /* an action this browser does not know: it keeps its own */ }
  };
  for (const action of ACTIONS) handle(action, handlers[action]);
  return () => {
    session.metadata = null;
    for (const action of ACTIONS) handle(action, null);
  };
}

/** where the audio is and how long it is, for the lock screen's bar; nothing until its length is known */
export function tellPosition(audio: HTMLAudioElement) {
  const session = sessionOf();
  if (!session?.setPositionState || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    session.setPositionState({
      duration: audio.duration,
      position: Math.min(audio.currentTime, audio.duration),
      playbackRate: audio.playbackRate || 1,
    });
  } catch { /* a position the browser will not take: the bar stays as it was */ }
}

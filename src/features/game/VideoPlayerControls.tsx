import { useEffect, useState, type RefObject } from 'react';
import type { Messages } from '../viewer-shared';
import { formatVideoTime, VIDEO_CONTROLS_TIMEOUT, VIDEO_SKIP, videoTimeLabel, type VideoPlayer } from './video-player';

export default function VideoPlayerControls({ player, frame, messages: t, onExit }: {
  player: VideoPlayer;
  frame: RefObject<HTMLElement | null>;
  messages: Messages;
  onExit: () => void;
}) {
  const { video } = player;
  const [media, setMedia] = useState(() => ({ paused: video.paused, time: video.currentTime, duration: player.duration }));
  const [shown, setShown] = useState(true);
  const [scrubbing, setScrubbing] = useState(false);

  useEffect(() => {
    const update = () => setMedia({ paused: video.paused, time: video.currentTime, duration: player.duration });
    const events = ['timeupdate', 'durationchange', 'loadedmetadata', 'seeking', 'play', 'pause', 'emptied'];
    for (const event of events) video.addEventListener(event, update);
    update();
    return () => { for (const event of events) video.removeEventListener(event, update); };
  }, [player, video]);

  useEffect(() => {
    const viewer = frame.current;
    let timer = 0;
    const reveal = () => {
      setShown(true);
      clearTimeout(timer);
      timer = window.setTimeout(() => setShown(false), VIDEO_CONTROLS_TIMEOUT);
    };
    const activity = ['pointermove', 'pointerdown', 'pointerup', 'focusin', 'keydown'];
    for (const event of activity) viewer?.addEventListener(event, reveal);
    reveal();
    return () => {
      clearTimeout(timer);
      for (const event of activity) viewer?.removeEventListener(event, reveal);
    };
  }, [frame]);

  return <div className="video-controls" role="group" aria-label={t.videoControls} data-shown={shown || scrubbing}>
    <div className="video-timeline">
      <input type="range" aria-label={t.videoProgress} aria-valuetext={videoTimeLabel(t, media.time, media.duration)}
        min={0} max={media.duration} step="any" value={media.time} disabled={!media.duration}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setScrubbing(true);
        }}
        onLostPointerCapture={() => setScrubbing(false)}
        onChange={(event) => {
          const time = Number(event.currentTarget.value);
          setMedia((previous) => ({ ...previous, time }));
          player.seek(time);
        }} />
      <span aria-hidden="true">{formatVideoTime(media.time)} / {formatVideoTime(media.duration)}</span>
    </div>
    <div className="video-buttons">
      <button type="button" aria-label={t.videoRestart} onClick={player.restart}>↺</button>
      <button type="button" aria-label={t.videoBack} onClick={() => player.skip(-VIDEO_SKIP)}>−10 s</button>
      <button type="button" aria-label={media.paused ? t.videoResume : t.videoPause} onClick={player.toggle}>{media.paused ? '▶' : 'Ⅱ'}</button>
      <button type="button" aria-label={t.videoForward} onClick={() => player.skip(VIDEO_SKIP)}>+10 s</button>
      <button type="button" onClick={onExit}>{t.vr360Exit}</button>
    </div>
  </div>;
}

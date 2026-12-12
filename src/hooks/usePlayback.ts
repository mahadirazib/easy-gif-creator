import { useEffect } from 'react';
import { useEditor } from '../store/editorStore';
import { frameCount } from '../engine/renderer';

/**
 * Drives real-time playback with requestAnimationFrame. Time is snapped to whole
 * frames (via setTime) so the preview shows exactly the frames the GIF will contain.
 */
export function usePlayback(): void {
  const isPlaying = useEditor((s) => s.isPlaying);

  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const startWall = performance.now();
    const startTime = useEditor.getState().currentTime;

    const tick = (now: number) => {
      const { doc, setTime, pause, currentTime } = useEditor.getState();
      const lastFrame = (frameCount(doc.duration, doc.fps) - 1) / doc.fps;
      let t = startTime + (now - startWall) / 1000;
      if (t >= doc.duration) {
        if (doc.loop) {
          t = t % doc.duration;
        } else {
          useEditor.setState({ currentTime: lastFrame });
          pause();
          return;
        }
      }
      const frameT = Math.floor(t * doc.fps + 1e-6) / doc.fps;
      if (Math.abs(frameT - currentTime) > 1e-9) setTime(frameT);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying]);
}

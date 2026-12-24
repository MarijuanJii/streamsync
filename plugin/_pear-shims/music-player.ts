/**
 * Minimal stand-in for Pear Desktop's `@/types/music-player` during standalone
 * `tsc --noEmit` checks. Only the members the StreamSync renderer uses are
 * declared here.
 */

export interface VideoData {
  video_id?: string;
  title?: string;
  author?: string;
  lengthSeconds?: string | number;
}

export interface MusicPlayer {
  loadVideoById: (
    videoId: string,
    startSeconds: number,
    suggestedQuality: string,
  ) => void;
  getVideoData: () => VideoData;
  getAdState: () => unknown;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlaybackRate: () => number;
  setPlaybackRate: (rate: number) => void;
  seekTo: (seconds: number) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  getPlayerState: () => number;
  addEventListener: (
    type: string,
    listener: (...args: any[]) => void,
    options?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener: (
    type: string,
    listener: (...args: any[]) => void,
    options?: boolean | EventListenerOptions,
  ) => void;
}

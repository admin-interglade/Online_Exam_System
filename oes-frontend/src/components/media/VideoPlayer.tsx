import { cn } from '@/utils/class-names';

import styles from './Media.module.css';

export interface VideoPlayerProps {
  /** `file`: a hosted video through a signed URL. `embed`: a provider player URL. */
  kind: 'file' | 'embed';
  src: string;
  title: string;
  /** Hides the browser's download control on a hosted video. */
  allowDownload?: boolean;
  className?: string;
}

/** A hosted video or a provider's embedded player. The caller validates the URL first. */
export function VideoPlayer({
  kind,
  src,
  title,
  allowDownload = true,
  className,
}: VideoPlayerProps) {
  if (kind === 'embed') {
    return (
      <iframe
        src={src}
        title={title}
        className={cn(styles.video, className)}
        allow="fullscreen; picture-in-picture"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    );
  }
  return (
    <video
      src={src}
      controls
      preload="metadata"
      aria-label={title}
      controlsList={allowDownload ? undefined : 'nodownload'}
      className={cn(styles.video, className)}
    >
      {/* Uploaded videos carry no caption file yet; the element keeps the player accessible. */}
      <track kind="captions" />
      Your browser cannot play this video.
    </video>
  );
}

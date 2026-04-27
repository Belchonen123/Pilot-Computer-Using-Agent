import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { Action } from '../shared/types';
import type { PilotBridge } from './pilot-types';

function actionLineForVision(a: Action): string {
  switch (a.action) {
    case 'screenshot':
      return 'Screenshot capture';
    case 'type':
      return `Typed text (${a.text.length} characters)`;
    case 'key':
      return `Key: ${a.text}`;
    case 'left_click':
      return `Left click at (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'right_click':
      return `Right click at (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'double_click':
      return `Double click at (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'mouse_move':
      return `Move mouse to (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'scroll':
      return `Scroll ${a.scroll_direction} at (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'wait':
      return `Wait ${a.duration}s`;
    case 'left_click_drag':
      return `Drag to (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'left_mouse_down':
    case 'left_mouse_up':
      return `${a.action} at (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'zoom':
      return 'Zoom region';
    default:
      return a.action;
  }
}

export function getCrosshairForAction(
  a: Action,
): { x: number; y: number } | null {
  switch (a.action) {
    case 'left_click':
    case 'right_click':
    case 'double_click':
    case 'middle_click':
    case 'triple_click':
    case 'mouse_move':
    case 'scroll':
    case 'left_mouse_down':
    case 'left_mouse_up':
      return { x: a.coordinate[0], y: a.coordinate[1] };
    case 'left_click_drag':
      return { x: a.coordinate[0], y: a.coordinate[1] };
    default:
      return null;
  }
}

type VisionModalProps = {
  pilot: PilotBridge;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  filePath: string;
  action: Action;
  timestamp: string;
};

export function VisionInlineThumb({
  pilot,
  filePath,
  onOpen,
  className,
}: {
  pilot: PilotBridge;
  filePath: string;
  onOpen: () => void;
  className?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setUrl(null);
      const r = await pilot.readScreenshotFile(filePath);
      if (!cancelled && r.ok) {
        setUrl(r.dataUrl);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pilot, filePath]);
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'block max-w-[200px] shrink-0 overflow-hidden rounded-md border border-border ring-offset-background transition hover:ring-2 hover:ring-ring/50 focus-visible:outline-none focus-visible:ring-2',
        className,
      )}
    >
      {url ? (
        <img src={url} alt="" className="h-auto w-full object-contain" />
      ) : (
        <div className="flex h-20 w-32 items-center justify-center bg-muted/50 text-[10px] text-muted-foreground">
          …
        </div>
      )}
    </button>
  );
}

export function VisionModal({
  pilot,
  open,
  onOpenChange,
  filePath,
  action,
  timestamp,
}: VisionModalProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [imgSize, setImgSize] = useState({ w: 0, h: 0 });
  const [err, setErr] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    void (async () => {
      setDataUrl(null);
      setErr(false);
      const r = await pilot.readScreenshotFile(filePath);
      if (cancelled) {
        return;
      }
      if (r.ok) {
        setDataUrl(r.dataUrl);
      } else {
        setErr(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pilot, open, filePath]);

  const ch = getCrosshairForAction(action);
  const line = actionLineForVision(action);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[90vh] max-w-4xl flex-col gap-2 overflow-hidden p-4 sm:max-w-4xl"
        showCloseButton
      >
        <DialogHeader className="shrink-0 text-left">
          <DialogTitle className="text-sm">What Pilot saw</DialogTitle>
          <p className="text-xs text-muted-foreground">
            {new Date(timestamp).toLocaleString()} — {line}
          </p>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {err || !dataUrl ? (
            <p className="text-sm text-destructive">
              {err ? 'Could not load this image.' : 'Loading…'}
            </p>
          ) : (
            <ScrollArea className="max-h-[70vh] min-h-[120px] rounded-md border border-border/60 pr-1">
              <div className="inline-block p-1">
                <div className="relative w-max max-w-none">
                  <img
                    src={dataUrl}
                    alt="Pilot screenshot"
                    className="max-w-none"
                    onLoad={(ev) => {
                      const t = ev.currentTarget;
                      setImgSize({
                        w: t.naturalWidth,
                        h: t.naturalHeight,
                      });
                    }}
                  />
                  {ch && imgSize.w > 0 && imgSize.h > 0 ? (
                    <div
                      className="pointer-events-none absolute"
                      style={{
                        left: `${(ch.x / imgSize.w) * 100}%`,
                        top: `${(ch.y / imgSize.h) * 100}%`,
                        transform: 'translate(-50%, -50%)',
                      }}
                    >
                      <div className="relative size-6 text-destructive drop-shadow">
                        <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-current" />
                        <span className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-current" />
                        <span className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-current" />
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </ScrollArea>
          )}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 pt-2">
            <p className="min-w-0 break-all text-[10px] text-muted-foreground">
              {filePath}
            </p>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                void navigator.clipboard.writeText(filePath).catch(() => {
                  // ignore
                });
              }}
            >
              Copy path
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

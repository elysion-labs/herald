import { CircleAlert } from 'lucide-react';
import { Toast } from 'radix-ui';

export interface VersionNotice {
  message: string;
  tone: 'error' | 'info';
}

export function VersionToast({ notice, onClose }: { notice?: VersionNotice; onClose: () => void }) {
  return (
    <Toast.Provider duration={4500} swipeDirection="right" label="版本提示">
      {notice && (
        <Toast.Root
          className="floating-surface flex items-start gap-2 px-4 py-3 text-sm"
          open
          onOpenChange={open => {
            if (!open) {
              onClose();
            }
          }}
        >
          {notice.tone === 'error' && (
            <CircleAlert className="text-destructive mt-0.5 size-4 shrink-0" aria-hidden="true" />
          )}
          <Toast.Title>{notice.message}</Toast.Title>
        </Toast.Root>
      )}
      <Toast.Viewport
        className="fixed right-4 bottom-4 z-60 m-0 w-max max-w-[calc(100%-2rem)] list-none p-0 outline-none"
        label="版本提示"
      />
    </Toast.Provider>
  );
}

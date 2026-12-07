import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { IconButton } from "./Button";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  closeLabel?: string;
  modal?: boolean;
  /** Where focus goes when the drawer closes; call `event.preventDefault()` to place it yourself. */
  onCloseAutoFocus?: (event: Event) => void;
}

/** Side drawer on desktop, bottom sheet under 768px (see index.css). Radix traps and restores focus. */
export function Drawer({ open, onOpenChange, title, subtitle, children, footer, closeLabel = "Close", modal = true, onCloseAutoFocus }: Props) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="drawer" aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}
          // A help tip about the drawer sits beside it; using the tip shouldn't close the drawer.
          onInteractOutside={(e) => { if ((e.target as Element | null)?.closest?.(".tip")) e.preventDefault(); }}>
          <div className="grab" aria-hidden />
          <div className="dh">
            <div>
              <Dialog.Title asChild>
                <h2>{title}</h2>
              </Dialog.Title>
              {subtitle && <p>{subtitle}</p>}
            </div>
            <Dialog.Close asChild>
              <IconButton label={closeLabel}>
                <X className="ic" aria-hidden />
              </IconButton>
            </Dialog.Close>
          </div>
          <div className="db">{children}</div>
          {footer && <div className="df">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

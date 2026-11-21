import * as DialogPrimitive from "@radix-ui/react-dialog"
import clsx from "clsx"
import { X } from "lucide-react"
import type { ComponentProps, ReactNode } from "react"

export function Button({ className, variant = "outline", type = "button", ...props }:
  ComponentProps<"button"> & { variant?: "outline" | "solid" | "ghost" }) {
  return <button className={clsx("button", `button--${variant}`, className)} type={type} {...props} />
}

export function Dialog({ open, onOpenChange, title, description, children }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content className="dialog-content" onCloseAutoFocus={event => event.preventDefault()}>
          <DialogPrimitive.Title className="dialog-title">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Description className="dialog-description">{description}</DialogPrimitive.Description>
          <DialogPrimitive.Close asChild>
            <Button variant="ghost" className="dialog-close icon-button" aria-label="Закрыть окно">
              <X size={20} aria-hidden />
            </Button>
          </DialogPrimitive.Close>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

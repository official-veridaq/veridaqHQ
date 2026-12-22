"use client"

type PaymentsUnavailableModalProps = {
  open: boolean
  onClose: () => void
  title: string
  description: string
}

export function PaymentsUnavailableModal({
  open,
  onClose,
  title,
  description,
}: PaymentsUnavailableModalProps) {
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-labelledby="payments-unavailable-title"
        aria-modal="true"
        className="bg-surface-card border-surface-border mx-4 w-full max-w-md rounded-xl border p-6 shadow-2xl"
        role="dialog"
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 id="payments-unavailable-title" className="text-foreground text-lg font-semibold">
            {title}
          </h2>
          <button
            aria-label="Close"
            className="text-muted hover:text-foreground transition-colors"
            onClick={onClose}
            type="button"
          >
            &times;
          </button>
        </div>
        <p className="text-muted text-sm leading-relaxed">{description}</p>
        <p className="text-muted mt-3 text-xs">
          Existing free verification credits remain available. No payment has been requested or
          processed.
        </p>
        <button
          className="bg-accent text-void hover:bg-accent/90 mt-6 w-full rounded px-4 py-2.5 text-sm font-medium transition-colors"
          onClick={onClose}
          type="button"
        >
          Close
        </button>
      </section>
    </div>
  )
}

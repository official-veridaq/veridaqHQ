"use client"

import { PaymentsUnavailableModal } from "@/components/payment/payments-unavailable-modal"

type CreditPurchaseModalProps = {
  open: boolean
  onClose: () => void
  onSuccess: () => void
}

export function CreditPurchaseModal({ open, onClose }: CreditPurchaseModalProps) {
  return (
    <PaymentsUnavailableModal
      open={open}
      onClose={onClose}
      title="Verification credits"
      description="Paid verification packs are temporarily unavailable while secure server-side payment settlement is being completed. You can continue using any free verification credits remaining on your account."
    />
  )
}

"use client"

import { PaymentsUnavailableModal } from "@/components/payment/payments-unavailable-modal"

type UpgradeModalProps = {
  open: boolean
  onClose: () => void
  onSuccess: () => void
}

export function UpgradeModal({ open, onClose }: UpgradeModalProps) {
  return (
    <PaymentsUnavailableModal
      open={open}
      onClose={onClose}
      title="Institution upgrade"
      description="Paid institution upgrades are temporarily unavailable while secure payment-provider settlement is being completed. Your current institution access remains unchanged."
    />
  )
}

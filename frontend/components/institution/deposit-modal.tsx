"use client"

import { PaymentsUnavailableModal } from "@/components/payment/payments-unavailable-modal"

type DepositModalProps = {
  open: boolean
  onClose: () => void
  onSuccess: () => void
}

export function DepositModal({ open, onClose }: DepositModalProps) {
  return (
    <PaymentsUnavailableModal
      open={open}
      onClose={onClose}
      title="Institution funding"
      description="Institution deposits are temporarily unavailable while secure Stellar payment verification is being completed. No deposit will be requested or recorded until the settlement flow is enabled."
    />
  )
}

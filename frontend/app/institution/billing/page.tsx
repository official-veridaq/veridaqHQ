"use client"
import { DashboardLayout } from "@/components/institution/layout"
import { GuardKyc } from "@/components/ui/guard-kyc"
import { api } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import { toast } from "@/components/ui/toast"
import { UpgradeModal } from "@/components/institution/upgrade-modal"
import { DepositModal } from "@/components/institution/deposit-modal"
import { ArrowUpCircle, CreditCard, RefreshCcw, Shield, Wallet, Sparkles } from "lucide-react"
import { useEffect, useState } from "react"

type BillingData = {
  paymasterBalance: string
  tier: "FREE" | "PAID"
  sponsoredPoolBalance?: string
  institutionBalance?: string
}

export default function InstitutionBilling() {
  const { user } = useAuth()
  const [data, setData] = useState<BillingData | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [showUpgrade, setShowUpgrade] = useState(false)
  const [showDeposit, setShowDeposit] = useState(false)

  function load() {
    if (!user) return
    api
      .get("/institution/billing")
      .then((res) => setData(res.data))
      .catch(() => toast.error("Failed to load billing data"))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    load()
  }, [user])

  async function syncBalance() {
    setSyncing(true)
    try {
      const { data: res } = await api.post("/institution/billing/sync")
      setData((prev) =>
        prev ? { ...prev, paymasterBalance: res.paymasterBalance ?? prev.paymasterBalance } : prev
      )
      toast.success("Paymaster balance synced from chain")
    } catch {
      toast.error("Failed to sync paymaster balance")
    } finally {
      setSyncing(false)
    }
  }

  const currentBalance = Number(data?.paymasterBalance || 0)
  const isLowBalance = data?.tier === "PAID" && currentBalance < 0.01

  return (
    <DashboardLayout title="Billing">
      {loading ? (
        <div className="text-muted flex h-64 items-center justify-center text-sm">Loading…</div>
      ) : (
        <GuardKyc>
          <UpgradeModal open={showUpgrade} onClose={() => setShowUpgrade(false)} onSuccess={load} />
          <DepositModal open={showDeposit} onClose={() => setShowDeposit(false)} onSuccess={load} />

          <div className="animate-fade-in space-y-6">
            {/* Tier Status */}
            <div className="border-surface-border from-surface-card to-void relative overflow-hidden rounded-xl border bg-gradient-to-br p-6">
              <div className="bg-accent/5 pointer-events-none absolute right-0 top-0 h-40 w-40 rounded-full blur-3xl" />
              <div className="relative z-10 flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="bg-accent/10 flex h-14 w-14 items-center justify-center rounded-2xl">
                    <Shield className="text-accent h-7 w-7" />
                  </div>
                  <div>
                    <p className="text-muted text-sm">Current Tier</p>
                    <p className="text-foreground text-2xl font-bold">{data?.tier ?? "FREE"}</p>
                  </div>
                </div>
                <span
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold ${
                    data?.tier === "PAID"
                      ? "bg-accent/10 text-accent"
                      : "bg-amber-500/10 text-amber-500"
                  }`}
                >
                  {data?.tier === "PAID" ? "Active" : "Free Tier"}
                </span>
              </div>

              {data?.tier === "FREE" ? (
                <div className="border-surface-border mt-6 border-t pt-4">
                  <p className="text-muted mb-3 text-sm">
                    Paid tier upgrades are temporarily unavailable while secure payment settlement
                    is being completed. Your current free-tier access remains active.
                  </p>
                  <button
                    onClick={() => setShowUpgrade(true)}
                    className="bg-accent text-void hover:bg-accent/90 inline-flex items-center gap-2 rounded px-5 py-2.5 text-sm font-medium transition-colors"
                  >
                    <CreditCard size={16} /> Upgrade availability
                  </button>
                </div>
              ) : (
                <div className="border-surface-border mt-6 border-t pt-4">
                  <p className="text-muted mb-3 text-sm">
                    Your institution is on the PAID tier. New deposits are temporarily unavailable;
                    existing paymaster balance information remains available.
                  </p>
                  <button
                    onClick={() => setShowDeposit(true)}
                    className="bg-accent text-void hover:bg-accent/90 inline-flex items-center gap-2 rounded px-5 py-2.5 text-sm font-medium transition-colors"
                  >
                    <ArrowUpCircle size={16} /> Deposit availability
                  </button>
                </div>
              )}
            </div>

            {/* Balance Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="border-surface-border bg-surface-card relative overflow-hidden rounded-xl border p-5">
                <div className="flex items-start justify-between">
                  <p className="text-muted text-sm">Paymaster Credit</p>
                  <Wallet className="text-accent h-4 w-4" />
                </div>
                <p
                  className={`mt-2 text-3xl font-bold ${isLowBalance ? "text-error" : "text-foreground"}`}
                >
                  {currentBalance.toFixed(4)}
                  <span className="text-muted ml-1 text-sm font-normal">XLM</span>
                </p>
                {isLowBalance && (
                  <p className="text-error mt-1 flex items-center gap-1 text-xs">
                    Low balance — deposit XLM to continue batch submissions
                  </p>
                )}
                <button
                  onClick={syncBalance}
                  disabled={syncing}
                  className="text-muted hover:text-foreground mt-3 inline-flex items-center gap-2 text-xs transition-colors"
                >
                  <RefreshCcw size={12} className={syncing ? "animate-spin" : ""} />
                  {syncing ? "Syncing" : "Sync from chain"}
                </button>
              </div>

              <div className="border-surface-border bg-surface-card rounded-xl border p-5">
                <div className="flex items-start justify-between">
                  <p className="text-muted text-sm">Institution Balance (On-Chain)</p>
                  <ArrowUpCircle className="text-accent h-4 w-4" />
                </div>
                <p className="text-foreground mt-2 text-3xl font-bold">
                  {Number(data?.institutionBalance || 0).toFixed(4)}
                  <span className="text-muted ml-1 text-sm font-normal">XLM</span>
                </p>
                {data?.tier === "PAID" && (
                  <button
                    onClick={() => setShowDeposit(true)}
                    className="bg-accent text-void hover:bg-accent/90 mt-3 inline-flex items-center gap-2 rounded px-3 py-1.5 text-xs font-medium transition-colors"
                  >
                    <ArrowUpCircle size={12} /> Deposit XLM
                  </button>
                )}
              </div>

              <div className="border-surface-border bg-surface-card rounded-xl border p-5">
                <div className="flex items-start justify-between">
                  <p className="text-muted text-sm">Sponsored Pool</p>
                  <Shield className="text-accent h-4 w-4" />
                </div>
                <p className="text-foreground mt-2 text-3xl font-bold">
                  {Number(data?.sponsoredPoolBalance || 0).toFixed(4)}
                  <span className="text-muted ml-1 text-sm font-normal">XLM</span>
                </p>
                <p className="text-muted mt-1 text-xs">Platform-sponsored gas pool</p>
              </div>
            </div>

            {/* Payment History Link */}
            <div className="border-surface-border bg-surface-card rounded-xl border p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="bg-accent/10 flex h-10 w-10 items-center justify-center rounded-xl">
                    <Sparkles className="text-accent h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-foreground font-medium">Payments accepted</p>
                    <p className="text-muted text-xs">Crossmint — Card, Bank Transfer, Apple Pay</p>
                  </div>
                </div>
                <a
                  href="/institution/payments"
                  className="text-accent text-xs font-medium hover:underline"
                >
                  View history
                </a>
              </div>
            </div>
          </div>
        </GuardKyc>
      )}
    </DashboardLayout>
  )
}

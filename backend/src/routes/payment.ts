import type { FastifyPluginAsync } from "fastify"
import { z } from "zod"
import { PaymentService } from "../services/payment.service.js"

export const paymentRoutes: FastifyPluginAsync = async (app) => {
  const paymentSvc = new PaymentService(app.prisma)

  app.addHook("preHandler", app.requireAuth)

  app.post("/create", async (_req, rep) => {
    return rep.code(503).send({
      error:
        "Paid verification packs are disabled until server-side payment settlement verification is configured.",
    })
  })

  app.get("/info", async (req) => {
    const payerRole = req.jwtPayload.role as "INSTITUTION" | "EMPLOYER"

    let institutionOnChainId: string | null = null
    let institutionName: string | null = null
    let currentBalance: string | null = null
    let credits: number | null = null
    let freeRemaining: number | null = null

    if (payerRole === "INSTITUTION") {
      const inst = await app.prisma.institution.findUnique({
        where: { id: req.jwtPayload.sub },
        select: { onChainId: true, name: true, tier: true },
      })
      if (inst) {
        institutionOnChainId = inst.onChainId
        institutionName = inst.name
      }
    }

    if (payerRole === "EMPLOYER") {
      const emp = await app.prisma.employer.findUnique({
        where: { id: req.jwtPayload.sub },
        select: { freeVerificationsRemaining: true, verificationCredits: true },
      })
      if (emp) {
        freeRemaining = emp.freeVerificationsRemaining
        credits = emp.verificationCredits
      }
    }

    return {
      crossmintEnabled: false,
      paymentsEnabled: false,
      paymentNotice:
        "Paid verification packs are temporarily unavailable. Existing free verification credits remain usable.",
      institutionOnChainId,
      institutionName,
      currentBalance,
      freeRemaining,
      credits,
      creditPacks: [],
    }
  })

  app.get("/list", async (req) => {
    const q = req.query as { page?: string; limit?: string }
    const payerRole = req.jwtPayload.role as "INSTITUTION" | "EMPLOYER"
    return paymentSvc.listPayments({
      payerId: req.jwtPayload.sub,
      payerRole,
      page: Number(q.page ?? 1),
      limit: Number(q.limit ?? 20),
    })
  })

  app.get("/:referenceId", async (req, rep) => {
    const { referenceId } = req.params as { referenceId: string }
    const payment = await paymentSvc.getPayment(referenceId)
    if (!payment) return rep.code(404).send({ error: "Payment not found" })
    if (payment.payerId !== req.jwtPayload.sub || payment.payerRole !== req.jwtPayload.role) {
      return rep.code(403).send({ error: "Access denied" })
    }
    return payment
  })

  app.post("/complete/fiat", async (_req, rep) => {
    return rep.code(503).send({
      error: "Fiat settlement is disabled until a verified payment-provider webhook is configured.",
    })
  })

  app.post("/complete/crypto", async (_req, rep) => {
    return rep.code(503).send({
      error: "Crypto settlement is disabled until the Stellar transaction is verified server-side.",
    })
  })

  app.post("/fail", async (req, rep) => {
    const body = z.object({ referenceId: z.string().min(1) }).parse(req.body)
    const payerRole = req.jwtPayload.role as "INSTITUTION" | "EMPLOYER"
    const result = await paymentSvc.failPayment(body.referenceId, req.jwtPayload.sub, payerRole)
    if ("error" in result)
      return rep.code(404).send({ error: "Payment not found or no longer pending" })
    return { failed: true }
  })

  app.get("/balance", async (req, rep) => {
    const payerRole = req.jwtPayload.role as "INSTITUTION" | "EMPLOYER"
    const balance = await paymentSvc.getPayerBalance(req.jwtPayload.sub, payerRole)
    if (!balance) return rep.code(404).send({ error: "Entity not found" })
    return balance
  })
}

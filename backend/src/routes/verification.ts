/**
 * Verification routes — employer submits credential verification requests.
 *
 * POST /api/verify/request       — create a new verification request
 * GET  /api/verify/request/:id   — poll status of a request
 * GET  /api/verify/history       — list all requests for the authenticated employer
 * GET  /api/verify/institutions  — list active institutions and their claim menus
 */

import type { FastifyPluginAsync } from "fastify"
import { z } from "zod"
import { ReportService } from "../services/report.service.js"
import { VerificationService } from "../services/verification.service.js"

const createRequestBody = z.object({
  institutionOnChainId: z.string().min(1),
  matricNumber: z.string().min(5).max(30),
  claimType: z.number().int().min(1).max(6),
  threshold: z.number().int().min(0).max(500).default(0),
  courseName: z.string().trim().min(1).max(120).optional(),
}).superRefine((data, ctx) => {
  if (data.claimType === 6 && !data.courseName) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["courseName"],
      message: "Course name is required for manual course-completion review",
    })
  }
})

export const verificationRoutes: FastifyPluginAsync = async (app) => {
  const verifySvc = new VerificationService(app.prisma)
  const reportSvc = new ReportService(app.prisma)

  // All verification routes require the caller to be an employer
  app.addHook("preHandler", app.requireEmployer)

  // ── Submit a request ────────────────────────────────────────────────────

  app.post("/request", async (req, rep) => {
    const { institutionOnChainId, matricNumber, claimType, threshold, courseName } =
      createRequestBody.parse(req.body)

    const employerId = req.jwtPayload.sub
    const payload = {
      employerId,
      institutionOnChainId,
      matricNumber,
      claimType,
      threshold,
      ...(courseName ? { courseName } : {}),
    }
    const result = await verifySvc.createRequest(payload)

    if (result.error === "REVOKED") return rep.code(409).send({ error: "Credential revoked" })
    if (result.error === "NOT_FOUND") return rep.code(404).send({ error: "Record not found" })
    if (result.error === "EMPLOYER_INACTIVE") {
      return rep.code(403).send({ error: "Employer account is not approved for verification" })
    }
    if (result.error === "INSTITUTION_INACTIVE") {
      return rep.code(403).send({ error: "Institution is not approved for verification" })
    }
    if (result.error === "COURSE_NAME_REQUIRED") {
      return rep.code(400).send({ error: "Course name is required for manual course-completion review" })
    }
    if (result.error === "CLAIM_NOT_SUPPORTED") {
      return rep.code(400).send({ error: "This claim type is not enabled by the institution" })
    }
    if (result.error === "EMPLOYER_NOT_INITIALISED") {
      return rep
        .code(503)
        .send({
          error: "Employer wallet is not registered on Stellar. Retry shortly or contact support.",
        })
    }
    if (result.error === "NO_VERIFICATIONS_REMAINING") {
      return rep
        .code(402)
        .send({ error: "No verification credits remain. Purchase a credit pack to continue." })
    }
    if (result.error === "REVOCATION_CHECK_FAILED") {
      return rep
        .code(503)
        .send({ error: "Unable to confirm credential revocation status. Retry later." })
    }
    if (result.error === "INSTITUTION_KEY_MISSING" || result.error === "INSTITUTION_KEY_INVALID") {
      return rep.code(500).send({ error: "Institution proof key is unavailable" })
    }
    return rep.code(202).send({ requestId: result.requestId, status: result.status })
  })

  // ── Poll status ─────────────────────────────────────────────────────────

  app.get("/request/:id", async (req, rep) => {
    const { id } = req.params as { id: string }
    const employerId = req.jwtPayload.sub

    const request = await verifySvc.getRequest(id, employerId)
    if (!request) return rep.code(404).send({ error: "Request not found" })

    return request
  })

  // ── History ─────────────────────────────────────────────────────────────

  app.get("/history", async (req) => {
    const employerId = req.jwtPayload.sub
    const query = req.query as { page?: string; limit?: string }
    const page = Math.max(1, Number(query.page ?? 1))
    const limit = Math.min(50, Math.max(1, Number(query.limit ?? 20)))

    return verifySvc.getHistory(employerId, page, limit)
  })

  // Report PDF

  app.get("/report/:id", async (req, rep) => {
    const { id } = req.params as { id: string }
    const employerId = req.jwtPayload.sub

    const result = await reportSvc.buildVerificationReport(id, employerId)
    if (result.error === "NOT_FOUND") return rep.code(404).send({ error: "Request not found" })
    if (result.error === "NOT_READY") return rep.code(409).send({ error: "Report not ready" })

    rep.header("content-type", "application/pdf")
    rep.header("content-disposition", `inline; filename="veridaq-report-${id}.pdf"`)
    return rep.send(result.buffer)
  })

  // ── Active institutions ─────────────────────────────────────────────────

  app.get("/institutions", async () => {
    return verifySvc.getActiveInstitutions()
  })
}

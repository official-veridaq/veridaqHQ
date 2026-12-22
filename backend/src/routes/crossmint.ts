import type { FastifyPluginAsync } from "fastify"

export const crossmintRoutes: FastifyPluginAsync = async (app) => {
  app.post("/create-order", { onRequest: [app.requireAuth] }, async (_req, rep) => {
    return rep.code(503).send({
      error:
        "Crossmint checkout is disabled until signed webhook settlement and order reconciliation are enabled.",
    })
  })

  app.post("/webhook", async (_req, rep) => {
    return rep.code(503).send({
      error: "Crossmint settlement is not enabled on this deployment.",
    })
  })
}

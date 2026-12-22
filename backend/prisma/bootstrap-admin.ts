/**
 * Optional production bootstrap for the first platform administrator.
 *
 * Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD as private deployment
 * variables for the first deployment. The script never creates demo users and
 * never changes an existing administrator's password.
 */
import { PrismaClient } from "@prisma/client"
import bcryptjs from "bcryptjs"

const prisma = new PrismaClient()

async function main() {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase()
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD

  if (!email && !password) {
    console.info("No bootstrap administrator configured; skipping.")
    return
  }
  if (!email || !password || password.length < 16) {
    throw new Error(
      "Set both BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD (at least 16 characters)."
    )
  }

  const existing = await prisma.admin.findUnique({ where: { email } })
  if (existing) {
    console.info("Bootstrap administrator already exists; leaving it unchanged.")
    return
  }

  const passwordHash = await bcryptjs.hash(password, 12)
  await prisma.admin.create({
    data: {
      email,
      passwordHash,
      name: "Platform Administrator",
    },
  })
  console.info("Initial platform administrator created.")
}

main()
  .catch((error) => {
    console.error("Administrator bootstrap failed:", error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })

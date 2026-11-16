import { PrismaClient } from "../generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { env } from "../config/env.js";

/**
 * One PrismaClient for the whole process — Prisma pools connections, and a
 * second client per route file would open a second pool against the same
 * database. The pg adapter takes the connection string from the validated
 * env config (a malformed DATABASE_URL stops the process at startup).
 */
const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

export const prisma = new PrismaClient({ adapter });

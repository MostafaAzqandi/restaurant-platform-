import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth, requireRole } from "../auth/guards.js";
import type { Category, Prisma } from "../../generated/prisma/client.js";

/**
 * Menu endpoints — categories (docs/api.md, "Menu (admin)"):
 *
 *   GET    /categories      any role   list the shop's categories
 *   POST   /categories      owner      create one (appended to the end)
 *   PATCH  /categories/:id  owner      rename, reorder, or hide one
 *
 * Tenant scoping (data-model.md rule 1): every query below filters by the
 * `shopId` that came from the JWT, never from the request. A category id that
 * belongs to another shop is reported as 404 CATEGORY_NOT_FOUND, so one shop
 * cannot even learn that the other's rows exist.
 *
 * Menu items (POST/PATCH /menu-items) are added in the next step of the same
 * module.
 */

/** Category ids are strings: the schema says UUID format, but the seed uses readable ids. */
const categoryParams = z.object({
  id: z.string().min(1).max(128),
});

const createCategoryBody = z.object({
  name: z.string().trim().min(1).max(100),
  // Omitted means "append to the end of this shop's list".
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});

const patchCategoryBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (body) =>
      body.name !== undefined || body.sortOrder !== undefined || body.isActive !== undefined,
    { message: "At least one of name, sortOrder, isActive is required" },
  );

const categoryResponse = z.object({
  id: z.string(),
  name: z.string(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  createdAt: z.string(), // ISO 8601 UTC
  updatedAt: z.string(),
});

const categoryListResponse = z.array(categoryResponse);

type CategoryRow = Category;

/** One response shape for every category endpoint, dates as ISO 8601 strings. */
function publicCategory(row: CategoryRow) {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function menuRoutes(app: FastifyInstance): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    "/categories",
    {
      preHandler: [requireAuth],
      schema: {
        tags: ["menu"],
        summary: "List the current shop's categories",
        description:
          "Ordered by sortOrder, then creation time. Hidden categories are included so an owner can bring them back.",
        response: { 200: categoryListResponse },
      },
    },
    async (request) => {
      const categories = await prisma.category.findMany({
        where: { shopId: request.user.shopId },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });
      return categories.map(publicCategory);
    },
  );

  typed.post(
    "/categories",
    {
      preHandler: [requireAuth, requireRole("owner")],
      schema: {
        tags: ["menu"],
        summary: "Create a category",
        body: createCategoryBody,
        response: { 201: categoryResponse },
      },
    },
    async (request, reply) => {
      const shopId = request.user.shopId;

      // Without an explicit sortOrder the new category goes last, which is
      // what an owner expects when adding one during service.
      let sortOrder = request.body.sortOrder;
      if (sortOrder === undefined) {
        const last = await prisma.category.findFirst({
          where: { shopId },
          orderBy: [{ sortOrder: "desc" }, { createdAt: "desc" }],
          select: { sortOrder: true },
        });
        sortOrder = (last?.sortOrder ?? 0) + 1;
      }

      const category = await prisma.category.create({
        data: { shopId, name: request.body.name, sortOrder },
      });

      reply.code(201);
      return publicCategory(category);
    },
  );

  typed.patch(
    "/categories/:id",
    {
      preHandler: [requireAuth, requireRole("owner")],
      schema: {
        tags: ["menu"],
        summary: "Edit or hide a category",
        description:
          "Set isActive to false to hide the category without deleting it. A category from another shop returns 404.",
        params: categoryParams,
        body: patchCategoryBody,
        response: { 200: categoryResponse },
      },
    },
    async (request) => {
      // findFirst with shopId in the same predicate: an id from another shop
      // is indistinguishable from a missing one (404, never 403).
      const existing = await prisma.category.findFirst({
        where: { id: request.params.id, shopId: request.user.shopId },
      });
      if (!existing) {
        throw new AppError("CATEGORY_NOT_FOUND", "Category not found", 404);
      }

      const { name, sortOrder, isActive } = request.body;
      const category = await prisma.category.update({
        where: { id: existing.id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(sortOrder !== undefined ? { sortOrder } : {}),
          ...(isActive !== undefined ? { isActive } : {}),
        } satisfies Prisma.CategoryUpdateInput,
      });

      return publicCategory(category);
    },
  );
}

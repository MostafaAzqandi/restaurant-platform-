import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../lib/errors.js";
import { requireAuth, requireRole } from "../auth/guards.js";
import type { Category, MenuItem, Prisma } from "../../generated/prisma/client.js";

/**
 * Menu endpoints (docs/api.md, "Menu (admin)"):
 *
 *   GET    /categories       any role   list the shop's categories
 *   POST   /categories       owner      create one (appended to the end)
 *   PATCH  /categories/:id   owner      rename, reorder, or hide one
 *   GET    /menu-items       any role   list items, optional ?categoryId=
 *   POST   /menu-items       owner      create an item
 *   PATCH  /menu-items/:id   owner      edit price, name, availability, ...
 *
 * Tenant scoping (data-model.md rule 1): every query below filters by the
 * `shopId` that came from the JWT, never from the request. Ids that belong to
 * another shop are reported as 404 (CATEGORY_NOT_FOUND / MENU_ITEM_NOT_FOUND),
 * so one shop cannot even learn that the other's rows exist.
 *
 * Prices are stored as integers in the shop's currency unit (invariant 2).
 * Only the menu sets them; an order copies the price at order time and the
 * client never sends a price for an order (invariant 3).
 */

/** Ids are strings: the schema says UUID format, but the seed uses readable ids. */
const idParam = z.object({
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

/* ------------------------------------------------------------------ items */

/**
 * Money is an integer in the shop's own currency unit — `rial` or `toman`,
 * chosen when the shop is created (invariant 2, decision 011). Never a float,
 * never a unit conversion on the client. The upper bound is generous but
 * keeps order totals far below Number.MAX_SAFE_INTEGER.
 */
const priceValue = z.number().int().min(0).max(1_000_000_000_000);

const itemDescription = z.string().trim().max(1000).nullable().optional();
const itemImageUrl = z.url().max(2000).nullable().optional();

const listMenuItemsQuery = z.object({
  categoryId: z.string().min(1).max(128).optional(),
});

const createMenuItemBody = z.object({
  categoryId: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(100),
  price: priceValue,
  description: itemDescription,
  imageUrl: itemImageUrl,
  isAvailable: z.boolean().optional(),
  // Omitted means "appended to the end of that category".
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});

const patchMenuItemBody = z
  .object({
    categoryId: z.string().min(1).max(128).optional(), // move to another category
    name: z.string().trim().min(1).max(100).optional(),
    price: priceValue.optional(),
    description: itemDescription,
    imageUrl: itemImageUrl,
    isAvailable: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: "At least one field is required",
  });

const menuItemResponse = z.object({
  id: z.string(),
  categoryId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  price: z.number().int(),
  imageUrl: z.string().nullable(),
  isAvailable: z.boolean(),
  sortOrder: z.number().int(),
  createdAt: z.string(), // ISO 8601 UTC
  updatedAt: z.string(),
});

const menuItemListResponse = z.array(menuItemResponse);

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

/** One response shape for every menu item endpoint; `null` means "cleared". */
function publicMenuItem(row: MenuItem) {
  return {
    id: row.id,
    categoryId: row.categoryId,
    name: row.name,
    description: row.description,
    price: row.price,
    imageUrl: row.imageUrl,
    isAvailable: row.isAvailable,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Resolves a category the caller is allowed to use: it must exist **and**
 * belong to their shop. A foreign or unknown id both answer 404, so category
 * ids from other shops are never confirmed (tenant isolation rule 1).
 */
async function requireCategoryInShop(shopId: string, categoryId: string): Promise<void> {
  const category = await prisma.category.findFirst({
    where: { id: categoryId, shopId },
    select: { id: true },
  });
  if (!category) {
    throw new AppError("CATEGORY_NOT_FOUND", "Category not found", 404);
  }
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
        params: idParam,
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

  typed.get(
    "/menu-items",
    {
      preHandler: [requireAuth],
      schema: {
        tags: ["menu"],
        summary: "List the current shop's menu items",
        description:
          "Grouped in the shop's category order, then by sortOrder. Pass ?categoryId= to get one category. Unavailable items are included so an owner can bring them back.",
        querystring: listMenuItemsQuery,
        response: { 200: menuItemListResponse },
      },
    },
    async (request) => {
      const shopId = request.user.shopId;
      const { categoryId } = request.query;

      if (categoryId !== undefined) {
        await requireCategoryInShop(shopId, categoryId);
      }

      const items = await prisma.menuItem.findMany({
        where: {
          shopId,
          ...(categoryId !== undefined ? { categoryId } : {}),
        },
        // Relation order first: items come out grouped by category in the
        // same order the categories are listed, not interleaved by sortOrder
        // (every category restarts its numbering at 1).
        orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }, { createdAt: "asc" }],
      });
      return items.map(publicMenuItem);
    },
  );

  typed.post(
    "/menu-items",
    {
      preHandler: [requireAuth, requireRole("owner")],
      schema: {
        tags: ["menu"],
        summary: "Create a menu item",
        description:
          "Price is an integer in the shop's currency unit. The category must belong to the shop (404 otherwise).",
        body: createMenuItemBody,
        response: { 201: menuItemResponse },
      },
    },
    async (request, reply) => {
      const shopId = request.user.shopId;
      const { categoryId, name, price, description, imageUrl, isAvailable } = request.body;

      await requireCategoryInShop(shopId, categoryId);

      // Without an explicit sortOrder the item goes last inside its category,
      // which is what an owner expects when adding one during service.
      let sortOrder = request.body.sortOrder;
      if (sortOrder === undefined) {
        const last = await prisma.menuItem.findFirst({
          where: { shopId, categoryId },
          orderBy: [{ sortOrder: "desc" }, { createdAt: "desc" }],
          select: { sortOrder: true },
        });
        sortOrder = (last?.sortOrder ?? 0) + 1;
      }

      const item = await prisma.menuItem.create({
        data: {
          shopId,
          categoryId,
          name,
          price,
          sortOrder,
          ...(description !== undefined ? { description } : {}),
          ...(imageUrl !== undefined ? { imageUrl } : {}),
          ...(isAvailable !== undefined ? { isAvailable } : {}),
        },
      });

      reply.code(201);
      return publicMenuItem(item);
    },
  );

  typed.patch(
    "/menu-items/:id",
    {
      preHandler: [requireAuth, requireRole("owner")],
      schema: {
        tags: ["menu"],
        summary: "Edit a menu item",
        description:
          "Any combination of the fields; send description or imageUrl as null to clear them. Set isAvailable to false to hide the item without deleting it. Ids from another shop return 404.",
        params: idParam,
        body: patchMenuItemBody,
        response: { 200: menuItemResponse },
      },
    },
    async (request) => {
      const shopId = request.user.shopId;

      const existing = await prisma.menuItem.findFirst({
        where: { id: request.params.id, shopId },
        select: { id: true },
      });
      if (!existing) {
        throw new AppError("MENU_ITEM_NOT_FOUND", "Menu item not found", 404);
      }

      const { categoryId, name, price, description, imageUrl, isAvailable, sortOrder } =
        request.body;

      // Moving the item is only allowed into a category of the same shop.
      if (categoryId !== undefined) {
        await requireCategoryInShop(shopId, categoryId);
      }

      const item = await prisma.menuItem.update({
        where: { id: existing.id },
        data: {
          ...(categoryId !== undefined ? { categoryId } : {}),
          ...(name !== undefined ? { name } : {}),
          ...(price !== undefined ? { price } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(imageUrl !== undefined ? { imageUrl } : {}),
          ...(isAvailable !== undefined ? { isAvailable } : {}),
          ...(sortOrder !== undefined ? { sortOrder } : {}),
        } satisfies Prisma.MenuItemUpdateInput,
      });

      return publicMenuItem(item);
    },
  );
}

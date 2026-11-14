import { config } from "dotenv";
config({ quiet: true });

import { PrismaClient } from "./generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  // Test query: count tables
  const pprisma = await prisma
  const shops = await prisma.shop.count();
  const users = await prisma.user.count();
  const categories = await prisma.category.count();
  const menuItems = await prisma.menuItem.count();

  console.log("Database connection works!");
  console.log({ shops, users, categories, menuItems });
  console.log(pprisma);
  
}

main()
  .catch((e) => {
    console.error("Query failed:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

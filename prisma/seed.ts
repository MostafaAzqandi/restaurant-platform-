import { config } from "dotenv";
config({ quiet: true });

import { PrismaClient } from "../src/generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "../src/modules/auth/password.js";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

// Demo login for both seeded users (see docs/deployment.md: seed data is
// development-only, never run in production).
const DEMO_PASSWORD = "demo1234";

async function main() {
  // رستوران نمونه
  const shop = await prisma.shop.upsert({
    where: { slug: "demo-restaurant" },
    update: {},
    create: {
      name: "رستوران سنتی ایرانی",
      slug: "demo-restaurant",
      phone: "021-12345678",
      address: "تهران، خیابان ولیعصر",
      currency: "toman",
      settings: {
        tax_percent: 10,
        printing_enabled: false,
      },
    },
  });
  console.log("فروشگاه:", shop.name);

  // کاربران
  const ownerPasswordHash = await hashPassword(DEMO_PASSWORD);
  const owner = await prisma.user.upsert({
    where: { phone: "09120000001" },
    // Also refresh the hash on re-seed so a placeholder row from an earlier
    // run ends up with a working demo password.
    update: { passwordHash: ownerPasswordHash },
    create: {
      shopId: shop.id,
      name: "مدیر رستوران",
      phone: "09120000001",
      passwordHash: ownerPasswordHash,
      role: "owner",
    },
  });
  console.log("کاربر:", owner.name);

  const cashier = await prisma.user.upsert({
    where: { phone: "09120000002" },
    update: { passwordHash: ownerPasswordHash },
    create: {
      shopId: shop.id,
      name: "صندوق‌دار",
      phone: "09120000002",
      passwordHash: ownerPasswordHash,
      role: "cashier",
    },
  });
  console.log("کاربر:", cashier.name);
  console.log("رمز عبور نمونه:", DEMO_PASSWORD);

  // دسته‌بندی‌ها
  const appetizers = await prisma.category.upsert({
    where: { id: "cat-appetizers" },
    update: {},
    create: {
      id: "cat-appetizers",
      shopId: shop.id,
      name: "پیش‌غذا",
      sortOrder: 1,
    },
  });

  const mains = await prisma.category.upsert({
    where: { id: "cat-mains" },
    update: {},
    create: {
      id: "cat-mains",
      shopId: shop.id,
      name: "غذای اصلی",
      sortOrder: 2,
    },
  });

  const drinks = await prisma.category.upsert({
    where: { id: "cat-drinks" },
    update: {},
    create: {
      id: "cat-drinks",
      shopId: shop.id,
      name: "نوشیدنی",
      sortOrder: 3,
    },
  });
  console.log("دسته‌بندی‌ها:", appetizers.name, mains.name, drinks.name);

  // منو
  const menuItems = [
    // پیش‌غذا
    {
      id: "item-1",
      categoryId: appetizers.id,
      name: "کشک بادمجان",
      description: "بادمجان کبابی با کشک و گردو",
      price: 120000,
      sortOrder: 1,
    },
    {
      id: "item-2",
      categoryId: appetizers.id,
      name: "میرزاقاسمی",
      description: "بادمجان دودی با سیر و گوجه",
      price: 100000,
      sortOrder: 2,
    },
    {
      id: "item-3",
      categoryId: appetizers.id,
      name: "زیتون پرورده",
      description: "زیتون سبز با گردو و سیر",
      price: 80000,
      sortOrder: 3,
    },

    // غذای اصلی
    {
      id: "item-4",
      categoryId: mains.id,
      name: "چلو کباب کوبیده",
      description: "کباب گوشت چرخ‌کرده با برنج زعفرانی",
      price: 350000,
      sortOrder: 1,
    },
    {
      id: "item-5",
      categoryId: mains.id,
      name: "چلو جوجه کباب",
      description: "جوجه کباب مریی‌شده با برنج زعفرانی",
      price: 280000,
      sortOrder: 2,
    },
    {
      id: "item-6",
      categoryId: mains.id,
      name: "قورمه‌سبزی",
      description: "خورش سبزی با لوبیا و گوشت",
      price: 220000,
      sortOrder: 3,
    },
    {
      id: "item-7",
      categoryId: mains.id,
      name: "فسنجان",
      description: "خورش انار و گردو با مرغ",
      price: 260000,
      sortOrder: 4,
    },
    {
      id: "item-8",
      categoryId: mains.id,
      name: "زرشک پلو با مرغ",
      description: "برنج زرشک با مرغ تکه‌تکه",
      price: 240000,
      sortOrder: 5,
    },

    // نوشیدنی
    {
      id: "item-9",
      categoryId: drinks.id,
      name: "دوغ",
      description: "دوغ سنتی با نعناع",
      price: 30000,
      sortOrder: 1,
    },
    {
      id: "item-10",
      categoryId: drinks.id,
      name: "چای ایرانی",
      description: "چای سیاه با هل و گلاب",
      price: 20000,
      sortOrder: 2,
    },
    {
      id: "item-11",
      categoryId: drinks.id,
      name: "شربت سکنجبین",
      description: "شربت نعناع و سرکه با خیار",
      price: 25000,
      sortOrder: 3,
    },
    {
      id: "item-12",
      categoryId: drinks.id,
      name: "آب پرتقال طبیعی",
      description: "آب پرتقال تازه",
      price: 45000,
      sortOrder: 4,
    },
  ];

  await Promise.all(
    menuItems.map((item) =>
      prisma.menuItem.upsert({
        where: { id: item.id },
        update: {},
        create: {
          id: item.id,
          shopId: shop.id,
          categoryId: item.categoryId,
          name: item.name,
          description: item.description,
          price: item.price,
          sortOrder: item.sortOrder,
        },
      }),
    ),
  );
  console.log("منو:", menuItems.length, "قلم");

  console.log("تکمیل شد ✅");
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

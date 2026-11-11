import { env } from "./config/env.js";

type Dish = {
  name: string;
  price: number;
};

const menu: Dish[] = [
  { name: "Koshari", price: 60 },
  { name: "Fattah", price: 95 },
];

function formatPrice(price: number): string {
  return `${price} EGP`;
}

console.log(`Menu (${menu.length} dishes):`);
for (const dish of menu) {
  console.log(`  ${dish.name} — ${formatPrice(dish.price)}`);
}
console.log(`Environment: ${env.NODE_ENV}, listening on http://localhost:${env.PORT}`);

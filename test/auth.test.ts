import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import {
  auth,
  createShop,
  createUser,
  deleteShops,
  signToken,
  startApp,
  type TestApp,
} from "./helpers.js";

/**
 * Auth endpoints (docs/api.md, "Auth"): login, phone normalisation, the
 * anti-enumeration rule, disabled accounts, and `/auth/me`.
 *
 * The three users are real rows with real scrypt hashes (decision 015), so
 * login goes through the same verify path production does. Tokens for the
 * `/auth/me` cases are signed directly when the point is the *user row*
 * behind a token (deleted, disabled) rather than the login flow itself.
 */

let app: TestApp;

let shop: Awaited<ReturnType<typeof createShop>>;
let owner: { id: string; phone: string };
let cashier: { id: string; phone: string };
/** Signed directly (not through login) so the tampered-token test has a real signature to break. */
let ownerToken: string;
/** Correct password, but the account is disabled — login must refuse it. */
let disabledPhone: string;
const DISABLED_PASSWORD = "disabled-secret-789";

const OWNER_PASSWORD = "owner-secret-123";
const CASHIER_PASSWORD = "cashier-secret-456";

async function login(phone: string, password: string) {
  return app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { phone, password },
  });
}

beforeAll(async () => {
  app = await startApp();

  shop = await createShop("Auth Test", "toman");
  owner = await createUser(shop.id, "owner", "Owner", OWNER_PASSWORD);
  cashier = await createUser(shop.id, "cashier", "Cashier", CASHIER_PASSWORD);

  const disabled = await createUser(shop.id, "cashier", "Disabled", DISABLED_PASSWORD);
  await prisma.user.update({ where: { id: disabled.id }, data: { isActive: false } });
  disabledPhone = disabled.phone;

  ownerToken = await signToken(app, shop.id, "owner", owner.id);
});

afterAll(async () => {
  await deleteShops([shop.id]);
  await app.close();
});

describe("POST /api/v1/auth/login", () => {
  it("returns a token plus the user and shop from the user's row", async () => {
    const res = await login(owner.phone, OWNER_PASSWORD);

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.token.split(".")).toHaveLength(3); // a JWT
    expect(body.user).toEqual({ id: owner.id, name: "Owner", phone: owner.phone, role: "owner" });
    expect(body.shop).toEqual({
      id: shop.id,
      name: shop.name,
      slug: shop.slug,
      currency: "toman",
    });
    // The response must never carry the stored hash.
    expect(JSON.stringify(body)).not.toContain("scrypt");
  });

  it("accepts Persian or Arabic digits and surrounding spaces", async () => {
    const persian = owner.phone.replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹".charAt(Number(d)));
    const arabic = owner.phone.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩".charAt(Number(d)));

    const withPersian = await login(persian, OWNER_PASSWORD);
    const withSpaces = await login(`  ${arabic}  `, OWNER_PASSWORD);

    expect(withPersian.statusCode).toBe(200);
    expect(withPersian.json().user.id).toBe(owner.id);
    expect(withSpaces.statusCode).toBe(200);
    expect(withSpaces.json().user.id).toBe(owner.id);
  });

  it("answers an unknown phone and a wrong password identically", async () => {
    const unknownPhone = await login("09120009999", OWNER_PASSWORD);
    const wrongPassword = await login(owner.phone, "not-the-password");

    expect(unknownPhone.statusCode).toBe(401);
    expect(wrongPassword.statusCode).toBe(401);
    // Same status, same code, same message: the endpoint cannot be used to
    // find out which phone numbers are registered.
    expect(unknownPhone.json()).toEqual(wrongPassword.json());
    expect(unknownPhone.json()).toEqual({
      error: { code: "INVALID_CREDENTIALS", message: "Invalid phone or password" },
    });
  });

  it("refuses a disabled account only after the password is right", async () => {
    const res = await login(disabledPhone, DISABLED_PASSWORD);

    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({
      error: { code: "ACCOUNT_DISABLED", message: "Account is disabled" },
    });
  });

  it("rejects empty credentials", async () => {
    const res = await login("", "");

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_ERROR");
  });
});

describe("GET /api/v1/auth/me", () => {
  it("returns the user and shop behind a login token", async () => {
    const loggedIn = await login(owner.phone, OWNER_PASSWORD);
    const token = loggedIn.json().token as string;

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(token),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      user: { id: owner.id, name: "Owner", phone: owner.phone, role: "owner" },
      shop: { id: shop.id, name: shop.name, slug: shop.slug, currency: "toman" },
    });
  });

  it("reports the role carried by the token", async () => {
    const token = await signToken(app, shop.id, "cashier", cashier.id);

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(token),
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().user.role).toBe("cashier");
  });

  it("rejects a request without a token", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/auth/me" });

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "Missing or invalid token" },
    });
  });

  it("rejects a tampered token", async () => {
    const parts = ownerToken.split(".");
    const [header, payload, signature] = [parts[0] ?? "", parts[1] ?? "", parts[2] ?? ""];
    const flipped = payload[0] === "A" ? "B" : "A";
    const tampered = `${header}.${flipped}${payload.slice(1)}.${signature}`;

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(tampered),
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("rejects a token whose user row no longer exists", async () => {
    const token = await signToken(app, shop.id, "owner");

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(token),
    });

    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });

  it("stops accepting a token once the account is disabled", async () => {
    const disabled = await prisma.user.findFirstOrThrow({ where: { phone: disabledPhone } });
    const token = await signToken(app, shop.id, "cashier", disabled.id);

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/auth/me",
      headers: auth(token),
    });

    // The token is still inside its lifetime (decision 010), but the row
    // says the account is off, so the session stops working here.
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("UNAUTHORIZED");
  });
});

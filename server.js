import express from "express";
import { WebSocketServer } from "ws";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 443);
const HOST = process.env.HOST || "0.0.0.0";
const SSL_CERT_PATH = process.env.SSL_CERT_PATH || "";
const SSL_KEY_PATH = process.env.SSL_KEY_PATH || "";
const DATA_DIR = path.join(__dirname, "data");
const STATE_PATH = path.join(DATA_DIR, "market-state.json");
const CERT_CONFIG_PATH = path.join(DATA_DIR, "cert-config.json");
const CERT_LOG_PATH = path.join(DATA_DIR, "cert-last-run.log");
const NGINX_RELOAD_DIR = process.env.NGINX_RELOAD_DIR || "/nginx-reload";
const AUTH_COOKIE = "isa_market_auth";
const AUTH_TTL_SECONDS = 60 * 60 * 12;
const AUTH_SECRET = process.env.AUTH_SECRET || "change-me-before-exposing-to-internet";
const USERS = {
  shop: { username: "shop", role: "shop" },
  admin: { username: "admin", role: "admin" }
};
const PASSWORD_HASH = crypto.createHash("sha256").update("itay2016").digest("hex");

const PRICING_LADDER = [
  { threshold: 0.1, priceCents: 400 },
  { threshold: 0.25, priceCents: 350 },
  { threshold: 0.5, priceCents: 300 },
  { threshold: 0.75, priceCents: 250 },
  { threshold: 1, priceCents: 200 }
];

const LUCKY_LADDER = [
  { threshold: 0.1, priceCents: 350 },
  { threshold: 0.25, priceCents: 300 },
  { threshold: 0.5, priceCents: 250 },
  { threshold: 0.75, priceCents: 200 },
  { threshold: 1, priceCents: 150 }
];

const PRODUCT_COLOR_OPTIONS = [
  "#ef4444",
  "#f97316",
  "#ff8a3d",
  "#84cc16",
  "#36d26a",
  "#22c55e",
  "#14b8a6",
  "#06b6d4",
  "#0ea5e9",
  "#3b82f6",
  "#6366f1",
  "#8b5cf6",
  "#a855f7",
  "#d946ef",
  "#ec4899",
  "#f4c533"
];

const LUCKY_COLOR = "#f4c533";

const PRODUCTS = [
  {
    id: "minecraft-cube",
    name: "Minecraft Infinity Cube",
    shortName: "Cube",
    kind: "known",
    basePriceCents: 200,
    maxPriceCents: 400,
    initialStock: 12,
    remainingStock: 12,
    color: "#36d26a",
    accent: "#132a19",
    description: "3D printed PETG cube with blocky Creeper style.",
    imageUrl: "/assets/minecraft-cube-photo.jpg"
  },
  {
    id: "spiral-cone",
    name: "Fidget Spiral Cone",
    shortName: "Cone",
    kind: "known",
    basePriceCents: 200,
    maxPriceCents: 400,
    initialStock: 12,
    remainingStock: 12,
    color: "#ff8a3d",
    accent: "#512108",
    description: "3D printed PETG spiral cone for fidget fun.",
    imageUrl: null
  },
  {
    id: "lucky-block",
    name: "Lucky Block",
    shortName: "Lucky",
    kind: "mystery",
    basePriceCents: 150,
    maxPriceCents: 400,
    initialStock: 999,
    remainingStock: 999,
    color: "#f4c533",
    accent: "#4d3700",
    description: "Mystery spin: 25% no prize, 75% chance to win an item.",
    imageUrl: null
  }
];

function slugify(value) {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
}

function base64url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function signToken(payload) {
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64url(JSON.stringify(payload));
  const signature = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(`${header}.${body}`)
    .digest("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  return `${header}.${body}.${signature}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  const expected = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(`${header}.${body}`)
    .digest("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const sigBuffer = Buffer.from(signature);
  const expBuffer = Buffer.from(expected);
  if (sigBuffer.length !== expBuffer.length || !crypto.timingSafeEqual(sigBuffer, expBuffer)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload?.sub || !payload?.role || !payload?.exp) return null;
    if (Date.now() >= payload.exp * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(headerValue = "") {
  return Object.fromEntries(
    String(headerValue)
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf("=");
        return index === -1 ? [part, ""] : [part.slice(0, index), decodeURIComponent(part.slice(index + 1))];
      })
  );
}

function readAuth(req) {
  const cookies = parseCookies(req.headers.cookie || "");
  const payload = verifyToken(cookies[AUTH_COOKIE]);
  if (!payload) return null;
  return {
    username: payload.sub,
    role: payload.role
  };
}

function requireAuth(roles = []) {
  return (req, res, next) => {
    const auth = readAuth(req);
    if (!auth) {
      res.status(401).json({ ok: false, message: "Authentication required." });
      return;
    }
    if (roles.length && !roles.includes(auth.role)) {
      res.status(403).json({ ok: false, message: "You do not have access to this action." });
      return;
    }
    req.auth = auth;
    next();
  };
}

function issueAuthCookie(req, res, user) {
  const token = signToken({
    sub: user.username,
    role: user.role,
    exp: Math.floor(Date.now() / 1000) + AUTH_TTL_SECONDS
  });
  const secure = process.env.COOKIE_SECURE === "true" || req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `${AUTH_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${AUTH_TTL_SECONDS}${secure ? "; Secure" : ""}`
  );
}

function clearAuthCookie(req, res) {
  const secure = process.env.COOKIE_SECURE === "true" || req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader(
    "Set-Cookie",
    `${AUTH_COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`
  );
}

function passwordMatches(input) {
  const provided = crypto.createHash("sha256").update(String(input || "")).digest("hex");
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(PASSWORD_HASH);
  return providedBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(providedBuffer, expectedBuffer);
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function money(cents) {
  return Number((cents / 100).toFixed(2));
}

function ratio(remaining, initial) {
  if (initial <= 0) return 0;
  return Math.max(0, Math.min(1, remaining / initial));
}

function pickPrice(rules, currentRatio) {
  for (const rule of rules) {
    if (currentRatio <= rule.threshold) {
      return rule.priceCents;
    }
  }
  return rules[rules.length - 1].priceCents;
}

function dynamicPrice(basePriceCents, maxPriceCents, currentRatio) {
  const gap = Math.max(0, maxPriceCents - basePriceCents);
  if (currentRatio <= 0.1) return maxPriceCents;
  if (currentRatio <= 0.25) return Math.round(basePriceCents + gap * 0.75);
  if (currentRatio <= 0.5) return Math.round(basePriceCents + gap * 0.5);
  if (currentRatio <= 0.75) return Math.round(basePriceCents + gap * 0.25);
  return basePriceCents;
}

function roundDownToQuarter(cents) {
  return Math.max(25, Math.floor(cents / 25) * 25);
}

function dynamicLuckyPrice(basePriceCents, maxPriceCents, currentRatio) {
  return roundDownToQuarter(dynamicPrice(basePriceCents, maxPriceCents, currentRatio));
}

function isValidProductColor(color) {
  return PRODUCT_COLOR_OPTIONS.includes(String(color || "").toLowerCase());
}

function normalizeColor(color, fallback) {
  const value = String(color || fallback || "").toLowerCase();
  return value || fallback;
}

function accentForColor(color) {
  const map = {
    "#ef4444": "#4b0b0b",
    "#f97316": "#5a2504",
    "#ff8a3d": "#512108",
    "#84cc16": "#33510a",
    "#36d26a": "#132a19",
    "#22c55e": "#0d4d27",
    "#14b8a6": "#0b4b44",
    "#06b6d4": "#0a4961",
    "#0ea5e9": "#0b4468",
    "#3b82f6": "#112f68",
    "#6366f1": "#25286a",
    "#8b5cf6": "#38256a",
    "#a855f7": "#481d73",
    "#d946ef": "#5b1164",
    "#ec4899": "#64153e",
    "#f43f5e": "#6a1526",
    "#fb7185": "#6d2531",
    "#f4c533": "#4d3700"
  };
  return map[normalizeColor(color)] || "#1f2937";
}

function ensureUniqueKnownColor(state, color, excludeProductId = "") {
  const normalized = normalizeColor(color);
  if (!normalized) {
    throw new Error("Choose a product color.");
  }
  if (!isValidProductColor(normalized)) {
    throw new Error("Choose one of the allowed product colors.");
  }
  if (normalized === LUCKY_COLOR) {
    throw new Error("Yellow is reserved for Lucky Block.");
  }

  const taken = state.products.some(
    (product) => product.kind === "known" && product.id !== excludeProductId && normalizeColor(product.color) === normalized
  );
  if (taken) {
    throw new Error("That color is already used by another product.");
  }

  return normalized;
}

function availableKnownColors(state, excludeProductId = "") {
  const used = new Set(
    state.products
      .filter((product) => product.kind === "known" && product.id !== excludeProductId)
      .map((product) => normalizeColor(product.color))
  );

  return PRODUCT_COLOR_OPTIONS.filter((color) => color !== LUCKY_COLOR && !used.has(color));
}

function createDefaultState() {
  const products = PRODUCTS.map((product) => ({
    ...product,
    currentPriceCents: product.basePriceCents,
    soldCount: 0
  }));

  const state = {
    version: 1,
    products,
    totals: {
      revenueCents: 0,
      itemsSold: 0,
      luckySold: 0,
      luckyNoPrizeCount: 0
    },
    recentSales: [],
    saleCounter: 1,
    activityCounter: 1,
    nextProductCounter: 1,
    lastLuckyResult: null,
    updatedAt: new Date().toISOString()
  };

  recalculatePrices(state);
  return state;
}

function resetSalesDataKeepProducts(state) {
  state.totals = {
    revenueCents: 0,
    itemsSold: 0,
    luckySold: 0,
    luckyNoPrizeCount: 0
  };
  state.recentSales = [];
  state.saleCounter = 1;
  state.activityCounter = 1;
  state.lastLuckyResult = null;

  for (const product of state.products) {
    product.soldCount = 0;
    if (product.kind === "known") {
      product.remainingStock = Math.max(0, Number(product.initialStock || 0));
    }
  }

  recalculatePrices(state);
  return state;
}

function readState() {
  ensureDataDir();
  if (!fs.existsSync(STATE_PATH)) {
    const fallback = createDefaultState();
    fs.writeFileSync(STATE_PATH, JSON.stringify(fallback, null, 2));
    return fallback;
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    hydrateState(parsed);
    recalculatePrices(parsed);
    return parsed;
  } catch {
    const fallback = createDefaultState();
    fs.writeFileSync(STATE_PATH, JSON.stringify(fallback, null, 2));
    return fallback;
  }
}

function hydrateState(state) {
  state.products ||= deepClone(PRODUCTS);
  state.totals ||= {
    revenueCents: 0,
    itemsSold: 0,
    luckySold: 0,
    luckyNoPrizeCount: 0
  };
  state.recentSales ||= [];
  state.saleCounter ||= state.recentSales.length + 1;
  state.activityCounter ||= 1;
  state.nextProductCounter ||= 1;
  state.lastLuckyResult ||= null;

  for (const product of state.products) {
    product.soldCount ||= 0;
    product.initialStock ||= 0;
    product.remainingStock = Math.max(0, product.remainingStock ?? product.initialStock);
    product.imageUrl ??= null;
    product.color = normalizeColor(product.color, product.id === "lucky-block" ? LUCKY_COLOR : product.color);
    if (product.id === "lucky-block") {
      product.color = LUCKY_COLOR;
    }
    product.accent ||= accentForColor(product.color);
  }

  state.recentSales = state.recentSales.map((sale) => ({
    canceled: false,
    canceledAt: null,
    lines: [],
    ...sale
  }));
}

function persistState(state) {
  state.updatedAt = new Date().toISOString();
  ensureDataDir();
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

function recalculatePrices(state) {
  const knownProducts = state.products.filter((product) => product.kind === "known");
  const lucky = state.products.find((product) => product.id === "lucky-block");

  for (const product of knownProducts) {
    product.currentPriceCents = dynamicPrice(
      product.basePriceCents,
      product.maxPriceCents,
      ratio(product.remainingStock, product.initialStock)
    );
  }

  const averageKnownRatio = knownProducts.length
    ? knownProducts.reduce((sum, product) => sum + ratio(product.remainingStock, product.initialStock), 0) /
      knownProducts.length
    : 0;
  lucky.currentPriceCents = dynamicLuckyPrice(lucky.basePriceCents, lucky.maxPriceCents, averageKnownRatio);
  lucky.availablePrizeStock = knownProducts.reduce((sum, product) => sum + product.remainingStock, 0);
  lucky.remainingStock = lucky.availablePrizeStock;
  lucky.initialStock = Math.max(lucky.initialStock || 0, lucky.availablePrizeStock || 0, 1);
  lucky.isSoldOut = lucky.availablePrizeStock <= 0;

  for (const product of knownProducts) {
    product.isSoldOut = product.remainingStock <= 0;
  }
}

function stateSnapshot(state) {
  const products = state.products.map((product) => ({
    ...product,
    currentPrice: money(product.currentPriceCents),
    basePrice: money(product.basePriceCents),
    maxPrice: money(product.maxPriceCents),
    stockRatio: ratio(product.remainingStock, product.initialStock),
    urgency:
      product.kind === "mystery"
        ? luckyUrgency(product)
        : stockUrgency(product.remainingStock, product.initialStock)
  }));

  const lucky = products.find((product) => product.id === "lucky-block");
  const knownProducts = products.filter((product) => product.kind === "known");
  const bestSeller = [...knownProducts].sort((a, b) => b.soldCount - a.soldCount)[0];
  const hottestProduct =
    bestSeller && bestSeller.soldCount > 0
      ? {
          id: bestSeller.id,
          name: bestSeller.name,
          soldCount: bestSeller.soldCount
        }
      : null;
  const luckyWinRate =
    state.totals.luckySold > 0
      ? (state.totals.luckySold - state.totals.luckyNoPrizeCount) / state.totals.luckySold
      : 0;

  return {
    products,
    totals: {
      ...state.totals,
      revenue: money(state.totals.revenueCents),
      luckyWinRate
    },
    stats: {
      bestSeller: bestSeller?.name || "No sales yet",
      hottestProduct,
      remainingUnits: knownProducts.reduce((sum, product) => sum + product.remainingStock, 0),
      averageKnownPrice:
        knownProducts.length
          ? knownProducts.reduce((sum, product) => sum + product.currentPrice, 0) / knownProducts.length
          : 0,
      luckyAvailable: !lucky.isSoldOut
    },
    recentSales: state.recentSales,
    lastLuckyResult: state.lastLuckyResult,
    productColors: {
      options: PRODUCT_COLOR_OPTIONS,
      lucky: LUCKY_COLOR
    },
    updatedAt: state.updatedAt
  };
}

function createSaleHistoryEntry(sale, productsById) {
  return {
    id: sale.id,
    createdAt: sale.createdAt,
    total: money(sale.totalCents),
    change: money(sale.changeCents),
    canceled: false,
    canceledAt: null,
    lines: sale.lines.map((line) => ({
      ...line
    })),
    summary: sale.lines
      .map((line) => {
        const product = productsById.get(line.productId);
        if (line.productId !== "lucky-block") {
          return `${line.quantity}x ${product.shortName}`;
        }
        const result = line.metadata?.resolvedProductName || "No Prize";
        return `Lucky -> ${result}`;
      })
      .join(" • ")
  };
}

function stockUrgency(remaining, initial) {
  const currentRatio = ratio(remaining, initial);
  if (remaining <= 0) return "sold-out";
  if (currentRatio <= 0.1) return "critical";
  if (currentRatio <= 0.25) return "low";
  if (currentRatio <= 0.5) return "medium";
  return "high";
}

function luckyUrgency(product) {
  if (product.isSoldOut) return "sold-out";
  const currentRatio = ratio(product.availablePrizeStock || 0, product.initialStock || 1);
  if (currentRatio <= 0.1) return "critical";
  if (currentRatio <= 0.25) return "low";
  if (currentRatio <= 0.5) return "medium";
  return "high";
}

function getLuckySegments(state) {
  const prizeProducts = state.products.filter(
    (product) => product.kind === "known" && product.remainingStock > 0
  );
  const totalPrizeStock = prizeProducts.reduce((sum, product) => sum + product.remainingStock, 0);

  const segments = [{ id: "no-prize", label: "No Prize", weight: 25, color: "#374151" }];

  if (totalPrizeStock <= 0) {
    return segments;
  }

  const prizeWeight = 75;
  for (const prizeProduct of prizeProducts) {
    segments.push({
      id: prizeProduct.id,
      label: prizeProduct.shortName,
      weight: prizeWeight * (prizeProduct.remainingStock / totalPrizeStock),
      color: prizeProduct.color
    });
  }

  return segments;
}

function chooseWeightedSegment(segments) {
  const totalWeight = segments.reduce((sum, segment) => sum + segment.weight, 0);
  const target = Math.random() * totalWeight;
  let current = 0;
  for (const segment of segments) {
    current += segment.weight;
    if (target <= current) {
      return segment;
    }
  }
  return segments[segments.length - 1];
}

function applySale(state, payload) {
  const productsById = new Map(state.products.map((product) => [product.id, product]));
  const items = Array.isArray(payload.items) ? payload.items : [];
  const cashReceivedCents = Number(payload.cashReceivedCents || 0);

  if (items.length === 0) {
    throw new Error("Add at least one item to the cart.");
  }

  for (const item of items) {
    const product = productsById.get(item.productId);
    if (!product) {
      throw new Error("Unknown product in sale.");
    }
    if (product.id === "lucky-block") {
      const prizeStock = state.products
        .filter((candidate) => candidate.kind === "known")
        .reduce((sum, candidate) => sum + candidate.remainingStock, 0);
      if (prizeStock <= 0) {
        throw new Error("Lucky Block cannot be sold because all prizes are sold out.");
      }
    } else if (product.remainingStock < item.quantity) {
      throw new Error(`${product.name} is sold out or does not have enough stock.`);
    }
  }

  recalculatePrices(state);

  const saleLines = [];
  const luckyResults = [];
  let totalCents = 0;

  for (const item of items) {
    const product = productsById.get(item.productId);
    const quantity = Math.max(1, Number(item.quantity || 1));

    if (product.id !== "lucky-block") {
      const lineTotal = quantity * product.currentPriceCents;
      totalCents += lineTotal;
      product.remainingStock -= quantity;
      product.soldCount += quantity;
      saleLines.push({
        productId: product.id,
        quantity,
        unitPriceCents: product.currentPriceCents,
        totalCents: lineTotal
      });
      continue;
    }

    for (let index = 0; index < quantity; index += 1) {
      recalculatePrices(state);
      const segments = getLuckySegments(state);
      const result = chooseWeightedSegment(segments);
      const luckyPriceCents = product.currentPriceCents;
      totalCents += luckyPriceCents;
      product.soldCount += 1;
      state.totals.luckySold += 1;

      let resolvedProduct = null;
      if (result.id !== "no-prize") {
        resolvedProduct = productsById.get(result.id);
        if (!resolvedProduct || resolvedProduct.remainingStock <= 0) {
          throw new Error("Lucky Block could not be resolved because prize stock changed.");
        }
        resolvedProduct.remainingStock -= 1;
        resolvedProduct.soldCount += 1;
      } else {
        state.totals.luckyNoPrizeCount += 1;
      }

      const outcome = {
        id: `lucky-${state.activityCounter++}`,
        priceCents: luckyPriceCents,
        resolvedProductId: resolvedProduct?.id || null,
        resolvedProductName: resolvedProduct?.name || "No Prize",
        isNoPrize: result.id === "no-prize",
        landingRatio: Number((0.18 + Math.random() * 0.64).toFixed(4)),
        wheelSegments: segments.map((segment) => ({
          ...segment,
          chance: Number((segment.weight / segments.reduce((sum, entry) => sum + entry.weight, 0)).toFixed(4))
        }))
      };

      luckyResults.push(outcome);
      saleLines.push({
        productId: product.id,
        quantity: 1,
        unitPriceCents: luckyPriceCents,
        totalCents: luckyPriceCents,
        metadata: {
          isNoPrize: outcome.isNoPrize,
          resolvedProductId: outcome.resolvedProductId,
          resolvedProductName: outcome.resolvedProductName,
          wheelSegments: outcome.wheelSegments
        }
      });

      state.lastLuckyResult = {
        ...outcome,
        spinToken: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
      };
    }
  }

  if (cashReceivedCents < totalCents) {
    throw new Error("Cash received is not enough.");
  }

  state.totals.revenueCents += totalCents;
  state.totals.itemsSold += items.reduce((sum, item) => sum + Number(item.quantity || 1), 0);

  const sale = {
    id: `sale-${state.saleCounter++}`,
    createdAt: new Date().toISOString(),
    totalCents,
    cashReceivedCents,
    changeCents: cashReceivedCents - totalCents,
    lines: saleLines,
    luckyResults
  };

  state.recentSales.unshift(createSaleHistoryEntry(sale, productsById));
  state.recentSales = state.recentSales.slice(0, 30);

  recalculatePrices(state);
  return sale;
}

function cancelSale(state, saleId) {
  const saleEntry = state.recentSales.find((entry) => entry.id === saleId);
  if (!saleEntry) {
    throw new Error("Sale not found.");
  }
  if (saleEntry.canceled) {
    throw new Error("Sale was already canceled.");
  }

  const productsById = new Map(state.products.map((product) => [product.id, product]));

  for (const line of saleEntry.lines) {
    const product = productsById.get(line.productId);
    if (!product) continue;

    if (line.productId === "lucky-block") {
      product.soldCount = Math.max(0, product.soldCount - line.quantity);
      state.totals.luckySold = Math.max(0, state.totals.luckySold - line.quantity);

      if (line.metadata?.isNoPrize) {
        state.totals.luckyNoPrizeCount = Math.max(0, state.totals.luckyNoPrizeCount - 1);
      } else if (line.metadata?.resolvedProductId) {
        const resolvedProduct = productsById.get(line.metadata.resolvedProductId);
        if (resolvedProduct) {
          resolvedProduct.remainingStock += 1;
          resolvedProduct.soldCount = Math.max(0, resolvedProduct.soldCount - 1);
        }
      }
      continue;
    }

    product.remainingStock += line.quantity;
    product.soldCount = Math.max(0, product.soldCount - line.quantity);
  }

  state.totals.revenueCents = Math.max(0, state.totals.revenueCents - Math.round(Number(saleEntry.total) * 100));
  state.totals.itemsSold = Math.max(
    0,
    state.totals.itemsSold - saleEntry.lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0)
  );

  saleEntry.canceled = true;
  saleEntry.canceledAt = new Date().toISOString();
  state.lastLuckyResult = null;
  recalculatePrices(state);
  return saleEntry;
}

function adjustInventory(state, payload) {
  const product = state.products.find((entry) => entry.id === payload.productId);
  if (!product) {
    throw new Error("Unknown product.");
  }
  const delta = Number(payload.delta || 0);
  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error("Inventory adjustment must not be zero.");
  }

  product.remainingStock = Math.max(0, product.remainingStock + delta);
  product.initialStock = Math.max(product.initialStock, product.remainingStock);
  recalculatePrices(state);
}

function addProduct(state, payload) {
  const name = String(payload.name || "").trim();
  const description = String(payload.description || "").trim();
  const initialStock = Number(payload.initialStock || 0);
  const basePriceCents = Number(payload.basePriceCents || 0);
  const imageUrl = typeof payload.imageUrl === "string" ? payload.imageUrl : null;
  const color = ensureUniqueKnownColor(state, payload.color);
  const accent = accentForColor(color);

  if (!name) {
    throw new Error("Product name is required.");
  }
  if (!Number.isInteger(initialStock) || initialStock <= 0) {
    throw new Error("Quantity must be a whole number above zero.");
  }
  if (!Number.isInteger(basePriceCents) || basePriceCents < 25 || basePriceCents > 400) {
    throw new Error("Price must be between 0.25 and 4.00 euros.");
  }
  if (state.products.length >= 6) {
    throw new Error("The shop can show up to 6 products total.");
  }

  const baseId = slugify(name) || `product-${state.nextProductCounter}`;
  let productId = baseId;
  while (state.products.some((product) => product.id === productId)) {
    productId = `${baseId}-${state.nextProductCounter++}`;
  }

  const product = {
    id: productId,
    name,
    shortName: name.length > 12 ? name.slice(0, 12) : name,
    kind: "known",
    basePriceCents,
    maxPriceCents: 400,
    initialStock,
    remainingStock: initialStock,
    color,
    accent,
    description: description || "New student-made product.",
    imageUrl,
    currentPriceCents: basePriceCents,
    soldCount: 0,
    isSoldOut: false
  };

  state.products.splice(state.products.length - 1, 0, product);
  state.nextProductCounter += 1;
  recalculatePrices(state);
  return product;
}

function deleteProduct(state, payload) {
  const productId = String(payload.productId || "");
  const index = state.products.findIndex((product) => product.id === productId);

  if (index === -1) {
    throw new Error("Product not found.");
  }

  const product = state.products[index];
  if (product.id === "lucky-block") {
    throw new Error("Lucky Block cannot be deleted.");
  }

  state.products.splice(index, 1);
  recalculatePrices(state);
  return product;
}

function updateProduct(state, payload) {
  const productId = String(payload.productId || "");
  const product = state.products.find((entry) => entry.id === productId);
  if (!product) {
    throw new Error("Product not found.");
  }

  const name = String(payload.name || "").trim();
  const description = String(payload.description || "").trim();
  const imageUrl = typeof payload.imageUrl === "string" ? payload.imageUrl : null;
  const initialStock = Number(payload.initialStock);
  const basePriceCents = Number(payload.basePriceCents);

  if (!name) {
    throw new Error("Product name is required.");
  }
  if (!Number.isInteger(initialStock) || initialStock <= 0) {
    throw new Error("Quantity must be a whole number above zero.");
  }
  if (!Number.isInteger(basePriceCents) || basePriceCents < 25 || basePriceCents > 400) {
    throw new Error("Price must be between 0.25 and 4.00 euros.");
  }

  if (product.kind === "known") {
    product.color = ensureUniqueKnownColor(state, payload.color || product.color, product.id);
    const soldUnits = Math.max(0, product.initialStock - product.remainingStock);
    product.initialStock = Math.max(initialStock, soldUnits);
    product.remainingStock = Math.max(0, product.initialStock - soldUnits);
  } else {
    product.color = LUCKY_COLOR;
    product.initialStock = 999;
    product.remainingStock = 999;
  }
  product.accent = accentForColor(product.color);

  product.name = name;
  product.shortName = name.length > 12 ? name.slice(0, 12) : name;
  product.description = description || product.description || "Student-made product.";
  product.imageUrl = imageUrl;
  product.basePriceCents = basePriceCents;
  recalculatePrices(state);
  return product;
}

// ─── TLS certificate management ─────────────────────────────────────────────

function readCertConfig() {
  if (!fs.existsSync(CERT_CONFIG_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(CERT_CONFIG_PATH, "utf8"));
  } catch {
    return null;
  }
}

function writeCertConfig(config) {
  ensureDataDir();
  fs.writeFileSync(CERT_CONFIG_PATH, JSON.stringify(config, null, 2));
}

function getCertStatus(domain) {
  if (!domain) return { status: "unconfigured" };
  const certPath = `/etc/letsencrypt/live/${domain}/cert.pem`;
  if (!fs.existsSync(certPath)) return { status: "no_cert", domain };
  try {
    const certPem = fs.readFileSync(certPath, "utf8");
    const cert = new crypto.X509Certificate(certPem);
    const validTo = new Date(cert.validTo);
    const daysLeft = Math.floor((validTo - Date.now()) / (1000 * 60 * 60 * 24));
    return {
      status: daysLeft > 0 ? "active" : "expired",
      domain,
      validTo: validTo.toISOString(),
      daysLeft,
    };
  } catch {
    return { status: "error", domain };
  }
}

function runCertbot(config, mode = "certonly") {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      AWS_ACCESS_KEY_ID: config.awsAccessKeyId,
      AWS_SECRET_ACCESS_KEY: config.awsSecretAccessKey,
      AWS_DEFAULT_REGION: config.awsRegion || "us-east-1",
      // Unset any proxy env that might interfere
      http_proxy: "",
      https_proxy: "",
    };

    const args =
      mode === "renew"
        ? ["renew", "--dns-route53", "--non-interactive"]
        : [
            "certonly",
            "--dns-route53",
            "--non-interactive",
            "--agree-tos",
            "--email", config.email,
            "-d", config.domain,
          ];

    const child = spawn("certbot", args, { env });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk) => { output += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => {
      try { fs.writeFileSync(CERT_LOG_PATH, output); } catch {}
      if (code === 0) {
        // Tell nginx which domain to use and signal a reload
        try {
          fs.writeFileSync("/etc/letsencrypt/.domain", config.domain);
          if (fs.existsSync(NGINX_RELOAD_DIR)) {
            fs.writeFileSync(path.join(NGINX_RELOAD_DIR, "trigger"), "1");
          }
        } catch {}
        resolve(output);
      } else {
        reject(new Error(`certbot exited with code ${code}\n${output.slice(-2000)}`));
      }
    });
  });
}

// Auto-renew: check daily and renew when fewer than 30 days remain
(function scheduleAutoRenewal() {
  const check = () => {
    const config = readCertConfig();
    if (!config?.domain) return;
    const status = getCertStatus(config.domain);
    if (status.status === "active" && status.daysLeft <= 30) {
      console.log(`[cert] Auto-renewing certificate for ${config.domain} (${status.daysLeft} days left)`);
      runCertbot(config, "renew").catch((err) => {
        console.error("[cert] Auto-renewal failed:", err.message);
      });
    }
  };
  // Initial check 30 s after startup
  setTimeout(check, 30_000);
  // Then every 24 h
  setInterval(check, 24 * 60 * 60 * 1000);
})();

// ─────────────────────────────────────────────────────────────────────────────

function loadTlsCredentials() {
  let certPath = SSL_CERT_PATH;
  let keyPath = SSL_KEY_PATH;
  if (!certPath || !keyPath) {
    const config = readCertConfig();
    if (config?.domain) {
      certPath = certPath || `/etc/letsencrypt/live/${config.domain}/fullchain.pem`;
      keyPath = keyPath || `/etc/letsencrypt/live/${config.domain}/privkey.pem`;
    }
  }
  if (certPath && keyPath && fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    return { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
  }
  return null;
}

const state = readState();
const app = express();
const tlsCreds = loadTlsCredentials();
const server = tlsCreds ? https.createServer(tlsCreds, app) : http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

app.set("trust proxy", 1);
app.use(express.json({ limit: "12mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  next();
});

function broadcastState(extra = {}) {
  const message = JSON.stringify({
    type: "state",
    payload: stateSnapshot(state),
    ...extra
  });

  for (const client of wss.clients) {
    if (client.readyState === 1) {
      client.send(message);
    }
  }
}

app.post("/api/auth/login", (req, res) => {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const user = USERS[username];
  if (!user || !passwordMatches(password)) {
    res.status(401).json({ ok: false, message: "Wrong username or password." });
    return;
  }
  issueAuthCookie(req, res, user);
  res.json({ ok: true, session: { username: user.username, role: user.role } });
});

app.post("/api/auth/logout", (req, res) => {
  clearAuthCookie(req, res);
  res.json({ ok: true });
});

app.get("/api/auth/session", (req, res) => {
  const auth = readAuth(req);
  if (!auth) {
    res.status(401).json({ ok: false, authenticated: false });
    return;
  }
  res.json({ ok: true, authenticated: true, session: auth });
});

app.get("/api/state", requireAuth(["shop", "admin"]), (_req, res) => {
  res.json(stateSnapshot(state));
});

app.post("/api/sale", requireAuth(["admin"]), (req, res) => {
  try {
    const sale = applySale(state, req.body || {});
    const luckyReveal = sale.luckyResults?.length ? state.lastLuckyResult : null;
    persistState(state);
    broadcastState({ event: "sale.completed", sale, luckyReveal });
    res.json({ ok: true, sale, state: stateSnapshot(state) });
  } catch (error) {
    res.status(400).json({ ok: false, message: error.message });
  }
});

app.post("/api/sale/cancel", requireAuth(["admin"]), (req, res) => {
  try {
    const sale = cancelSale(state, String(req.body?.saleId || ""));
    persistState(state);
    broadcastState({ event: "sale.canceled", sale });
    res.json({ ok: true, sale, state: stateSnapshot(state) });
  } catch (error) {
    res.status(400).json({ ok: false, message: error.message });
  }
});

app.post("/api/inventory", requireAuth(["admin"]), (req, res) => {
  try {
    adjustInventory(state, req.body || {});
    persistState(state);
    broadcastState({ event: "inventory.changed" });
    res.json({ ok: true, state: stateSnapshot(state) });
  } catch (error) {
    res.status(400).json({ ok: false, message: error.message });
  }
});

app.post("/api/reset", requireAuth(["admin"]), (_req, res) => {
  const fresh = createDefaultState();
  Object.assign(state, fresh);
  persistState(state);
  broadcastState({ event: "state.reset" });
  res.json({ ok: true, state: stateSnapshot(state) });
});

app.post("/api/reset-sales", requireAuth(["admin"]), (_req, res) => {
  resetSalesDataKeepProducts(state);
  persistState(state);
  broadcastState({ event: "sales.reset" });
  res.json({ ok: true, state: stateSnapshot(state) });
});

app.post("/api/products", requireAuth(["admin"]), (req, res) => {
  try {
    const product = addProduct(state, req.body || {});
    persistState(state);
    broadcastState({ event: "product.created", product });
    res.json({ ok: true, product, state: stateSnapshot(state) });
  } catch (error) {
    res.status(400).json({ ok: false, message: error.message });
  }
});

app.delete("/api/products/:productId", requireAuth(["admin"]), (req, res) => {
  try {
    const product = deleteProduct(state, { productId: req.params.productId });
    persistState(state);
    broadcastState({ event: "product.deleted", productId: product.id });
    res.json({ ok: true, product, state: stateSnapshot(state) });
  } catch (error) {
    res.status(400).json({ ok: false, message: error.message });
  }
});

app.put("/api/products/:productId", requireAuth(["admin"]), (req, res) => {
  try {
    const product = updateProduct(state, {
      ...req.body,
      productId: req.params.productId
    });
    persistState(state);
    broadcastState({ event: "product.updated", product });
    res.json({ ok: true, product, state: stateSnapshot(state) });
  } catch (error) {
    res.status(400).json({ ok: false, message: error.message });
  }
});

// ─── Certificate management API (admin-only) ─────────────────────────────────

app.get("/api/cert/status", requireAuth(["admin"]), (_req, res) => {
  const config = readCertConfig();
  const certStatus = getCertStatus(config?.domain || "");
  const lastLog = fs.existsSync(CERT_LOG_PATH)
    ? fs.readFileSync(CERT_LOG_PATH, "utf8").slice(-4000)
    : null;
  res.json({
    config: config ? { domain: config.domain, email: config.email, awsRegion: config.awsRegion } : null,
    certStatus,
    lastLog,
  });
});

app.post("/api/cert/config", requireAuth(["admin"]), (req, res) => {
  const { domain, email, awsAccessKeyId, awsSecretAccessKey, awsRegion } = req.body || {};
  if (!domain || !email || !awsAccessKeyId || !awsSecretAccessKey) {
    res.status(400).json({ ok: false, message: "domain, email, awsAccessKeyId, and awsSecretAccessKey are required." });
    return;
  }
  writeCertConfig({ domain, email, awsAccessKeyId, awsSecretAccessKey, awsRegion: awsRegion || "us-east-1" });
  res.json({ ok: true });
});

app.post("/api/cert/issue", requireAuth(["admin"]), async (req, res) => {
  const config = readCertConfig();
  if (!config) {
    res.status(400).json({ ok: false, message: "Save certificate configuration first." });
    return;
  }
  try {
    const output = await runCertbot(config, "certonly");
    res.json({ ok: true, output: output.slice(-4000) });
  } catch (error) {
    res.status(500).json({ ok: false, message: error.message });
  }
});

app.post("/api/cert/renew", requireAuth(["admin"]), async (req, res) => {
  const config = readCertConfig();
  if (!config) {
    res.status(400).json({ ok: false, message: "No certificate configuration found." });
    return;
  }
  try {
    const output = await runCertbot(config, "renew");
    res.json({ ok: true, output: output.slice(-4000) });
  } catch (error) {
    res.status(500).json({ ok: false, message: error.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────

app.get(["/", "/shop", "/stats", "/admin"], (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

wss.on("connection", (socket) => {
  socket.send(JSON.stringify({ type: "state", payload: stateSnapshot(state) }));
});

server.on("upgrade", (req, socket, head) => {
  const auth = readAuth(req);
  if (!auth) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.auth = auth;
    wss.emit("connection", ws, req);
  });
});

server.listen(PORT, HOST, () => {
  const scheme = tlsCreds ? "https" : "http";
  console.log(`ISA Market app running on ${scheme}://${HOST}:${PORT}`);
});

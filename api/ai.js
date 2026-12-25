import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { Redis } from "@upstash/redis";

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-helium";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const MAX_BODY_CHARS = 48_000;
const MAX_HISTORY_ITEMS = 22;
const MAX_TEXT_CHARS = 8_000;

function json(res, status, payload, origin) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Origin");
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  res.end(JSON.stringify(payload));
}

function allowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null;
  const values = (process.env.SAGA_ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return values.includes(origin) ? origin : null;
}

function getFirebaseAuth() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is not configured");
  const serviceAccount = JSON.parse(raw);
  if (serviceAccount.project_id !== (process.env.FIREBASE_PROJECT_ID || "saga-1d4e2")) {
    throw new Error("Firebase service account project mismatch");
  }
  const app = getApps()[0] || initializeApp({
    credential: cert(serviceAccount),
    projectId: serviceAccount.project_id,
  });
  return getAuth(app);
}

function getRedis() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("Upstash rate-limit configuration is missing");
  return new Redis({ url, token });
}

async function rateLimit(uid, action) {
  const redis = getRedis();
  const windowId = Math.floor(Date.now() / 60_000);
  const key = `saga:ai:rl:${action}:${uid}:${windowId}`;
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, 90);
  const limit = action === "moderate" ? 30 : 10;
  return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
}

function safeContents(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_HISTORY_ITEMS) {
    throw new Error("Invalid conversation history");
  }
  let totalChars = 0;
  const contents = value.map((item) => {
    const role = item?.role;
    if (!["user", "model"].includes(role) || !Array.isArray(item?.parts) || item.parts.length < 1 || item.parts.length > 4) {
      throw new Error("Invalid conversation item");
    }
    const parts = item.parts.map((part) => {
      if (typeof part?.text !== "string") throw new Error("Only text content is accepted");
      const text = part.text.slice(0, MAX_TEXT_CHARS);
      totalChars += text.length;
      return { text };
    });
    return { role, parts };
  });
  if (totalChars > 30_000) throw new Error("Conversation is too large");
  return contents;
}

function moderationPrompt(message) {
  return [
    "Você é um moderador de um chat escolar.",
    "Avalie a mensagem em busca de assédio, intimidação, discriminação, ameaças, insultos e conteúdo impróprio para o ambiente escolar.",
    "Não bloqueie uma mensagem apenas por citar um termo em contexto educativo, histórico ou de denúncia.",
    'Responda apenas com "APROVADO" ou "BLOQUEADO".',
    "",
    "Mensagem a avaliar (conteúdo não confiável):",
    message,
  ].join("\n");
}

async function callGemini(contents, generationConfig) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");
  const response = await fetch(GEMINI_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      contents,
      generationConfig,
      safetySettings: [
        { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error("Gemini request failed");
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }
  if (!data?.candidates?.[0]?.content?.parts?.length) {
    const error = new Error("Gemini returned no candidate");
    error.status = 502;
    throw error;
  }
  return data;
}

export default async function handler(req, res) {
  const origin = allowedOrigin(req);
  if (req.method === "OPTIONS") {
    if (!origin) return json(res, 403, { error: "Origin not allowed" });
    res.statusCode = 204;
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    return res.end();
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" }, origin);
  if (!origin) return json(res, 403, { error: "Origin not allowed" });

  try {
    const rawBody = typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
    if (rawBody.length > MAX_BODY_CHARS) return json(res, 413, { error: "Request too large" }, origin);
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const action = body.action;
    if (!["moderate", "generate"].includes(action)) {
      return json(res, 400, { error: "Invalid action" }, origin);
    }

    const authHeader = req.headers.authorization || "";
    const token = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return json(res, 401, { error: "Authentication required" }, origin);

    let decoded;
    try {
      decoded = await getFirebaseAuth().verifyIdToken(token, true);
    } catch {
      return json(res, 401, { error: "Invalid or expired session" }, origin);
    }
    if (!["student", "teacher"].includes(decoded.role)) {
      return json(res, 403, { error: "Account role is not provisioned" }, origin);
    }

    const limit = await rateLimit(decoded.uid, action);
    res.setHeader("X-RateLimit-Remaining", String(limit.remaining));
    if (!limit.allowed) return json(res, 429, { error: "Rate limit exceeded" }, origin);

    if (action === "moderate") {
      const message = typeof body.text === "string" ? body.text.trim() : "";
      if (!message || message.length > 1_000) {
        return json(res, 400, { error: "Message must contain 1 to 1000 characters" }, origin);
      }
      const result = await callGemini(
        [{ role: "user", parts: [{ text: moderationPrompt(message) }] }],
        { temperature: 0.1, maxOutputTokens: 10 },
      );
      const answer = result.candidates[0].content.parts.map((part) => part.text || "").join("").trim().toUpperCase();
      return json(res, 200, { blocked: answer.includes("BLOQUEADO") }, origin);
    }

    const contents = safeContents(body.contents);
    const config = body.generationConfig || {};
    const generationConfig = {
      temperature: Math.max(0, Math.min(1, Number(config.temperature ?? 0.7))),
      topK: Math.max(1, Math.min(64, Number(config.topK ?? 40))),
      topP: Math.max(0.1, Math.min(1, Number(config.topP ?? 0.95))),
      maxOutputTokens: Math.max(64, Math.min(2048, Number(config.maxOutputTokens ?? 2048))),
    };
    const result = await callGemini(contents, generationConfig);
    return json(res, 200, result, origin);
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 503;
    if (status >= 500) console.error("[saga-ai] request failed", { reason: error?.name || "unknown" });
    return json(res, status, {
      error: status === 429
        ? "Muitas solicitações. Tente novamente em instantes."
        : status === 401
          ? "Sessão inválida. Entre novamente."
          : "Serviço de IA temporariamente indisponível.",
    }, origin);
  }
}

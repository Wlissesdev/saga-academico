import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const [email, role] = process.argv.slice(2);
if (!email || !["student", "teacher"].includes(role)) {
  console.error("Uso: node scripts/set-user-role.mjs email student|teacher");
  process.exit(2);
}
const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!raw) {
  console.error("FIREBASE_SERVICE_ACCOUNT_JSON ausente. Use uma credencial privada, nunca o GitHub.");
  process.exit(2);
}
const serviceAccount = JSON.parse(raw);
if (serviceAccount.project_id !== "saga-1d4e2") throw new Error("Projeto Firebase incorreto.");
const app = getApps()[0] || initializeApp({ credential: cert(serviceAccount) });
const auth = getAuth(app);
const user = await auth.getUserByEmail(email.trim().toLowerCase());
const existing = user.customClaims || {};
await auth.setCustomUserClaims(user.uid, { ...existing, role });
console.log(`Perfil ${role} atribuído ao usuário ${user.email}. Ele deve entrar novamente para renovar o token.`);

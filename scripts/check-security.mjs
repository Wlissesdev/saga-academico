import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const publicFiles = [
  "login.html",
  "firebase-sidebar.js",
  "aluno/alunochat.html",
  "aluno/alunonexus.html",
  "aluno/alunoexercicios.html",
];
const forbiddenPatterns = [
  { label: "hard-coded Gemini API key", pattern: /GEMINI_API_KEY\s*=\s*["'][^"']+["']/ },
  { label: "direct Gemini API key header", pattern: /x-goog-api-key/i },
  { label: "direct Gemini Developer API URL", pattern: /generativelanguage\.googleapis\.com/ },
];
const failures = [];

for (const relative of publicFiles) {
  const file = path.join(root, relative);
  const content = fs.readFileSync(file, "utf8");
  for (const check of forbiddenPatterns) {
    if (check.pattern.test(content)) failures.push(`${relative}: ${check.label}`);
  }
}

JSON.parse(fs.readFileSync(path.join(root, "database.rules.json"), "utf8"));
JSON.parse(fs.readFileSync(path.join(root, "firebase.json"), "utf8"));

if (failures.length) {
  console.error("Security checks failed:\n" + failures.join("\n"));
  process.exit(1);
}

console.log("SAGA static security checks passed.");

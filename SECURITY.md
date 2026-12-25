# SAGA — Segurança e configuração de produção

## Referências e baseline
- OWASP ASVS 5.0.0
- OWASP Top 10 2025
- NIST SP 800-218 SSDF
- Firebase Authentication ID-token verification

## Correções no repositório
- As chamadas Gemini passam por /api/ai; nenhuma chave Gemini deve existir no HTML ou JavaScript do navegador.
- O endpoint verifica ID tokens Firebase no servidor e exige custom claim role=student ou role=teacher.
- O endpoint usa CORS de origem exata, valida payload e limite de caracteres, timeout de upstream e rate limit por usuário via Upstash Redis.
- A configuração do modelo é server-side e usa Gemini Helium por padrão.
- Script de operador em scripts/set-user-role.mjs para atribuir custom claims usando credencial privada.
- A chave Firebase Web continua sendo uma configuração pública de cliente; restrinja-a por domínio e APIs no Google Cloud e use regras de Realtime Database para autorizar dados.

## Secrets necessários na Vercel
- FIREBASE_PROJECT_ID=saga-1d4e2
- FIREBASE_SERVICE_ACCOUNT_JSON (JSON integral da service account, privado)
- GEMINI_API_KEY (chave nova e privada; a chave antiga exposta no histórico precisa ser revogada)
- GEMINI_MODEL=gemini-helium
- UPSTASH_REDIS_REST_URL
- UPSTASH_REDIS_REST_TOKEN
- SAGA_ALLOWED_ORIGINS (origens HTTPS exatas, separadas por vírgula; inclua previews somente se necessário)

Não prefixe secrets com NEXT_PUBLIC_ nem os coloque em HTML/JS.

## Ativação controlada
1. Crie secrets no ambiente Preview primeiro.
2. Atribua custom claims aos usuários legítimos com o script do operador.
3. Teste login de aluno, professor, usuário sem role, chat, Nexus e gerador.
4. Configure e valide as regras do Realtime Database antes de abrir dados acadêmicos. O repositório não contém as regras ativas do Firebase; a configuração no Console ainda precisa ser inspecionada.
5. Depois dos testes, configure Production e faça deploy.

## Limitações conhecidas
- Alterações no GitHub não revogam chaves já expostas e não configuram secrets na Vercel.
- A chave Firebase Web é pública por desenho; a proteção depende de restrições de domínio/API e regras corretas do Realtime Database.
- As chamadas IA retornam 503 até os secrets e o Redis rate limit serem configurados.
- O conteúdo fornecido aos modelos externos é enviado ao provedor de IA; exiba aviso de privacidade aos usuários e não envie dados sensíveis de alunos.
- Este repositório ainda precisa de auditoria das regras de Realtime Database e autorização de todas as páginas do professor.

## Testes
Execute `npm install`, um teste autenticado de cada ação, requests sem token/role e acima do rate limit, depois confira build e deploy.

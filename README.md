# Bot Consulta (Supabase + Cloudflare Workers)

Consultas via Telegram usando adapters da **CPF.CNPJ API** e da **APIBrasil**, com painel administrativo, pagamentos via Mercado Pago e retenção de dados conforme LGPD.

## Arquitetura

- **Supabase Edge Functions (Deno/TypeScript)**: webhooks Telegram/Mercado Pago, API admin, `health`, expiração de assinaturas e expurgo de dados.
- **Postgres + RLS**: usuários, planos, assinaturas, pagamentos, consultas, resultados, cache, consentimento, DSR, auditoria, sessões do bot e limitadores. service role fica apenas no backend.
- **React + Vite + TypeScript + Tailwind**: painel administrativo servido como SPA estática via Cloudflare Workers Static Assets (`workers.dev`).
- **pg_cron**: expiração diária de assinaturas e retenção de dados.

## Estrutura

- `supabase/migrations/`: schema, funções, índices, RLS, cron e seed.
- `supabase/functions/`: Edge Functions em Deno/TypeScript.
- `supabase/functions/_shared/`: regras de negócio compartilhadas (crypto, billing, queries, DSR e adapters dos provedores).
- `web/`: SPA administrativa e `wrangler.jsonc` dos Workers Static Assets.
- `scripts/migrate/`: migração Firestore → Postgres com re-encriptação Fernet → AES-GCM.
- `tests/`: testes Vitest das regras portadas.

Firebase não é usado para hospedar ou executar o bot. O SDK Firebase permanece somente no importador pontual do Firestore em `scripts/migrate/`.

## Setup local

1. Instale Node 20+, npm, Docker e Supabase CLI.
2. `npm install` na raiz.
3. Copie `.env.example` para `.env` e `web/.env.example` para `web/.env`; preencha os valores locais.
4. `supabase start` e `supabase db reset`.
5. `supabase functions serve --env-file .env`.
6. `npm run dev` para abrir o painel em `http://localhost:5173`.
7. Configure `ADMIN_EMAIL` como segredo do Supabase e crie o usuário admin no Supabase Auth com `app_metadata: { "role": "admin" }` e e-mail correspondente. No primeiro acesso ao painel, o perfil em `public.users` é criado/vinculado automaticamente somente para esse e-mail autorizado.

## Migração do Firestore

1. Preencha `FIREBASE_SERVICE_ACCOUNT_JSON` (ou use `GOOGLE_APPLICATION_CREDENTIALS`), `FERNET_KEY`, `FERNET_PREVIOUS_KEYS`, `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`.
2. Execute `npm run migrate --workspace bot-consulta-migrate`.
3. O script gera IDs determinísticos a partir dos IDs legados e imprime as contagens finais por tabela.

Senhas bcrypt não são importáveis: recrie o usuário admin pelo Auth Admin API.

## Deploy

### Supabase

1. `supabase link --project-ref SEU_PROJECT_REF` e `supabase db push`.
2. Configure os segredos com `supabase secrets set NOME=valor` para as variáveis de runtime do `.env.example`, incluindo `APP_ENV=production`, `ENCRYPTION_KEYS` (ou `FERNET_KEY`; `SECRET_KEY` é o fallback legado), os tokens dos provedores, `MERCADOPAGO_PAYER_EMAIL`, `CRON_SECRET` e `ALLOWED_ORIGINS` para o domínio do painel. `APP_ENV` é opcional e assume `production`; `APP_ENV=dev` só é aceito com Supabase local.
3. Registre `project_url` e o mesmo valor de `CRON_SECRET` como `cron_secret_key` no Vault para os jobs pg_cron. Chamadas manuais ao endpoint `sync-api-catalog` também exigem `apikey: CRON_SECRET` ou `x-cron-secret: CRON_SECRET`.
4. Faça deploy das funções:
   - `supabase functions deploy health`
   - `supabase functions deploy telegram-webhook`
   - `supabase functions deploy mercadopago-webhook`
   - `supabase functions deploy admin-api`
   - `supabase functions deploy expire-subscriptions`
   - `supabase functions deploy retention-purge`
   - `supabase functions deploy sync-api-catalog`

`admin-api` desativa a verificação JWT do gateway para permitir o preflight CORS; a própria função valida o Bearer token e exige perfil admin ativo. Preserve essa validação no código e faça novo deploy de `admin-api` após alterar essa configuração.

As validações de runtime são específicas por função: o webhook Telegram não deixa de responder `/start` por falta de credenciais de pagamento ou de um provedor não usado naquele momento; o painel exige apenas as configurações de Supabase/Auth/admin necessárias.

### Cloudflare Workers (workers.dev)

- Root directory: `web`.
- Framework preset: Vite.
- Build command: `npm run build`.
- Deploy command: `npm run deploy` (nunca deixe vazio nem use `None`).
- Build output directory: `dist`.
- `web/wrangler.jsonc` aponta `assets.directory` para `./dist` e usa `not_found_handling: single-page-application`.
- Variáveis: `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
- URL esperada: `https://bot-consulta.ankecs.workers.dev`.

Se o projeto for Cloudflare Pages clássico, mantenha apenas build/output (`dist`) e use `true` como deploy command; não combine as duas configurações no mesmo projeto.

## Webhooks

- Telegram: aponte para a URL de `telegram-webhook` e configure o header `X-Telegram-Bot-Api-Secret-Token` com `TELEGRAM_WEBHOOK_SECRET`.
- Mercado Pago: aponte para a URL de `mercadopago-webhook` e configure `MERCADOPAGO_WEBHOOK_SECRET` para validar `x-signature`. O webhook confirma valor e moeda contra o checkout antes de creditar; eventos de estorno recuperam créditos disponíveis e bloqueiam a conta se houver saldo a recuperar.

## Consultas disponíveis

Os módulos são organizados em grupos no Telegram e podem ser ativados, removidos, reagrupados e reprecificados no painel:

- CPF: consulta básica Lookalike (#21), endereço completo CPF F (#3), H — relacionamentos (#14), Programas Sociais (#22), CNS (#24), CNH (#29) e Crédito Completo PF + Cadastro Positivo (#315).
- CNPJ: C (#10).
- Placa: Base Nacional (APIBrasil) e Leilão Plus (#513).
- CPF ou CNPJ: Protestos em Cartório Nacional (#303).
- APIBrasil: busca cadastral por telefone; base nacional (veículo e proprietário pela placa); multas RENAINF, restrições e CRLV BA; CADIN Estadual; certidões TRF, TRT, Polícia Federal, TSE, TJ, estaduais, CNJ, STM, municipais, MPF e certidões conjuntas PF/PJ; parcelas do Bolsa Família por NIS e BPC.

O adapter CPF.CNPJ usa `GET https://api.cpfcnpj.com.br/{token}/{pacote}/{documento}`; o token no caminho da URL deve permanecer secreto e está vinculado ao IP de saída do servidor. Configure `CPF_CNPJ_API_TOKEN` e permita o IP de saída no painel do provedor. CNPJ alfanumérico é enviado em maiúsculas e sem pontuação. Resultados de pacotes síncronos são extraídos dos campos de resposta fora do envelope; nos pacotes assíncronos, o resultado é extraído do campo `data`. Respostas antigas no cache são renormalizadas a partir do retorno bruto criptografado, sem uma nova chamada cobrada ao provedor.

CPF F (#3) retorna nome, nascimento, gênero e endereço completo. O custo de provedor é R$ 1,35; o preço inicial do bot é R$ 2,25 (margem bruta de 40%) e pode ser alterado no catálogo.

O adapter APIBrasil usa `POST https://gateway.apibrasil.io/api/v2` com `Authorization: Bearer ...`; configure `APIBRASIL_TOKEN` como segredo do backend. O painel não aceita URLs ou credenciais arbitrárias: novos tipos de provedor exigem um adapter suportado no código. Os custos iniciais dos módulos APIBrasil seguem os valores publicados pelo provedor e usam margem bruta padrão de 25%, editável por módulo; cobrança sugerida = custo ÷ (1 − margem), arredondada para centavos.

Na APIBrasil, a Certidão Estadual PJ usa `/consulta/cnpj/credits`, Antecedentes PF envia o tipo `antecedentes-criminais-pf`, e a consulta TRF valida a região de 1 a 6 e a envia como número. A migration `0023_apibrasil_contract_alignment.sql` atualiza os metadados desses módulos nas bases existentes.

Antes de executar qualquer consulta, o Telegram exibe o valor máximo e o saldo disponível e solicita confirmação explícita; consultas atendidas pelo cache não são cobradas, e qualquer mudança na cotação exige nova confirmação. O Telegram coleta os campos de cada consulta em etapas, valida-os e armazena temporariamente o estado da coleta criptografado. Consultas com dados pessoais só podem ser iniciadas no chat privado. Erros HTTP e erros de negócio APIBrasil (inclusive erro informado no corpo com HTTP 200) não são tratados como sucesso; falhas na consulta estornam o valor reservado. A ação “Sincronizar catálogo” consulta `GET /{token}/saldo/{pacote}` da CPF.CNPJ API; o campo `pacote.saldo` é a quantidade restante de consultas daquele pacote, não o saldo monetário da conta. O valor exibido no painel é uma estimativa dessa quantidade multiplicada pelo custo configurado por consulta.

## Administração de usuários

A rota `/admin/users` não lista cadastros automaticamente: a busca explícita aceita Telegram ID, nome ou e-mail. Ajustes de saldo são registrados no razão da carteira; a exclusão direta de contas é bloqueada para preservar os registros financeiros e pedidos de remoção de dados devem passar pelo fluxo de privacidade LGPD.

## LGPD

Consentimento versionado é exigido no `/start`; `/meusdados` exporta os dados paginados do titular e `/excluirmeusdados` abre uma solicitação revisada no painel. A aprovação bloqueia o acesso, remove a conta Auth e os vínculos/sessões do Telegram, limpa cache e resultados, anonimiza consultas e remove dados pessoais de pagamentos. Registros financeiros necessários à auditoria são preservados. Consultas com dados pessoais só podem ser feitas no chat privado do bot. O cache de resultados é isolado por usuário e os resultados crus são removidos após `RAW_RETENTION_DAYS`. Valide a base legal e a política de privacidade juridicamente antes de produção.

## Testes

- `npm run test`
- `npm run typecheck`
- `npm run lint`
- `npm run build`
- `supabase test db` quando o Supabase CLI estiver disponível.

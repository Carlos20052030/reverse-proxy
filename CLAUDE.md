# Nuntix — reverse-proxy & nuntix-web

## Estrutura e deploy
- Backend proxy em Go na raiz; frontend React + Vite + TypeScript + Tailwind em `frontend/` (testes com Vitest).
- Push na `main` dispara deploy automático no GitHub Actions.
- **Nunca usar `git add .`:** manter o binário `proxy` e alterações em `node_modules/` fora de commits de frontend. Fazer `git add` explícito dos arquivos do slice.

## Contratos reais da API de webhooks
- Status válidos de entrega no Postgres: `pending`, `queued`, `in_flight`, `succeeded`, `dead` (não existe `failed`).
- `POST /api/webhooks/deliveries/{id}/resend`:
  - Aceito apenas quando a entrega está em `dead` ou `succeeded`.
  - `202 Accepted`: `{ id, status: "pending", attempts }` (sem `next_attempt_at`; não zera `attempts`).
  - `400` / `404` / `409`: JSON `{ "error": "..." }` (`invalid delivery id`, `delivery not found`, `delivery cannot be reset for resend`).
  - `401`: `text/plain` vindo do proxy; `webhooksApiFetch` intercepta antes do parse JSON, limpa o token e lança `Error('Unauthorized - redirected to login')`.

## Convenções do frontend (`frontend/src/pages/Webhooks.tsx`)
- Não exportar constantes/helpers do arquivo de componente (regra `react-refresh/only-export-components`).
- Usar `ReadonlySet<Delivery['status']>` para listas de status (`RESENDABLE_STATUSES`, `ACTIVE_DELIVERY_STATUSES`).
- `WebhooksApiError` em `frontend/src/lib/webhooksApi.ts` deve ser `class` (não `interface`), para suportar `instanceof`.
- Polling do modal (`1500 ms`, limite `10` tentativas) usa `useRef` e flag `cancelled` no `useEffect`, evitando loop ao atualizar `deliveries` e updates após fechar/trocar de modal.
- Sincronizar `last_delivery_status` na tabela principal via `syncLastDeliveryStatus` (`useCallback`).

## Gates obrigatórios antes de encerrar ou commitar
Execute no terminal e cole a saída real (sem resumir no condicional):
1. `cd frontend && npm test`
2. `cd frontend && npx eslint <arquivos_alterados>` (obs.: `Webhooks.test.tsx` já tem erros antigos de `@typescript-eslint/no-explicit-any`; não adicionar novos erros/warnings nos arquivos tocados)
3. `cd frontend && npm run build` (`tsc -b && vite build`)
4. `git diff --stat` e `git status -sb`

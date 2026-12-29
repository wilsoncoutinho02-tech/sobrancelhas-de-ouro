# Sobrancelhas de Ouro — Agendamento Online

Site público de agendamento para estúdio de design de sobrancelhas, com painel administrativo separado, banco de dados gratuito no Supabase, salvamento de agendamentos e clientes, confirmação por WhatsApp e sincronização com o Google Agenda.

**Idioma:** pt-BR
**Tema:** dourado, cartões brancos arredondados, botões escuros, mobile-first — mesmo padrão visual da versão feita no Muse.
**Sem dados inventados:** o projeto abre vazio por design. Endereço, WhatsApp, Instagram, serviços, preços, chave Pix e horários são cadastrados por você no painel ADM.

---

## O que está incluído

### Página da cliente (pública)
- Fluxo em 3 passos, como no site original de referência:
  1. **Procedimento** — cartões de serviços com preço, duração e descrição
  2. **Data** — calendário mensal + horários livres de verdade (calculados a partir dos horários de funcionamento, da duração do serviço e dos agendamentos já existentes)
  3. **Dados** — nome, WhatsApp e CPF, e confirmação
- Tela de confirmação com valor do sinal via Pix (quando configurado) e botão **Confirmar pelo WhatsApp**, que abre o `wa.me` do estúdio com a mensagem do agendamento já preenchida.
- Botão flutuante de WhatsApp e rodapé com endereço e horários.

### Painel ADM — só por `/adm`
Não há nenhum link ou atalho para o painel na página de agendamento.
Acesse adicionando `/adm` no final da URL do site (também aceita `#/adm`).

No painel você faz tudo sozinho:
- **Agendamentos:** lista agrupada por dia, mudar status (pendente / confirmado / cancelado / concluído), botão de WhatsApp da cliente
- **Procedimentos:** criar, editar e excluir serviços (nome, preço, duração, descrição, itens incluídos) e subir a imagem de cada procedimento (upload para o Supabase Storage; aparece na tela de detalhe do procedimento)
- **Horários:** definir horário de funcionamento e o almoço (opcional) por dia da semana e bloquear dias específicos. Com almoço, o último atendimento da manhã termina até o início dele e a tarde recomeça no fim do almoço; os dois campos vazios = sem almoço naquele dia
- **Benefícios:** aba “O que você recebe”, com imagem + texto por item (upload para o Supabase Storage)
- **Estúdio:** editar nome, frase de destaque, WhatsApp, endereço, Instagram, chave Pix e % do sinal; trocar a imagem da página inicial (com prévia e voltar à imagem padrão)
- **Google Agenda:** ver a conta conectada, verificar a conexão, conectar e desconectar. Desconectar é no nível do painel: para de salvar novos eventos lá, mas **não apaga** os eventos já criados nem revoga a conexão do Google no Muse.

> **Aviso sobre segurança:** o acesso por `/adm` é por obscuridade, não é login com senha. Para uso real, ative o Supabase Auth (ver “Endurecendo o acesso ADM” abaixo) e troque as políticas RLS comentadas no `schema.sql`. Não publique a `service_role key` no frontend.

---

## Arquitetura

```
Navegador (cliente / ADM)
   │  @supabase/supabase-js (anon key, só leitura pública + inserir agendamento)
   ▼
Supabase (plano grátis)
   ├─ Postgres: services, working_hours, blocked_days, bookings, clients, benefits, settings
   ├─ Storage: bucket "studio-images" (imagem da capa + imagens dos benefícios e dos procedimentos)
   └─ Edge Function: create-calendar-event (cria evento no Google Agenda quando configurado)
```

- **Frontend:** página única `index.html` + `styles.css` + `app.js` (HTML/CSS/JS puro, sem build). Pode ser publicado como site estático.
- **Backend / banco:** Supabase. Não há servidor próprio para manter.
- **Google Agenda:** via Edge Function. Se não estiver configurado, o agendamento **ainda é salvo no Supabase** e aparece com status “não sincronizado” — o agendamento nunca falha por causa do Google Agenda.

---

## Passo a passo para colocar no ar

### 1) Criar o projeto gratuito no Supabase
1. Acesse https://supabase.com e crie uma conta (e-mail ou GitHub).
2. **New project** → dê um nome, ex.: `sobrancelhas-de-ouro` → escolha uma senha forte para o banco → escolha a região mais próxima (ex.: São Paulo / `sa-east-1`, se disponível).
3. Aguarde o projeto ficar pronto (1–2 minutos).

### 2) Rodar o `schema.sql`
1. No Supabase, abra **SQL Editor** → **New query**.
2. Copie todo o conteúdo de `supabase/schema.sql` e cole.
3. Clique em **Run**. Isso cria as tabelas, índices, políticas de RLS e o bucket de imagens.
4. Confira em **Table Editor** que apareceram: `services`, `working_hours`, `blocked_days`, `bookings`, `clients`, `benefits`, `settings`.

> O arquivo `supabase/seed.sql` é **vazio por design**: nenhum serviço, preço, WhatsApp ou Pix é inventado. Você cadastra tudo no painel ADM.
>
> **Banco que já existe:** em vez de rodar o `schema.sql` inteiro, aplique as migrações de `supabase/migrations/` na ordem (são idempotentes). A `002_working_hours_lunch.sql` cria as colunas do horário de almoço — sem ela, a página pública funciona normalmente (sem almoço), mas o ADM não consegue salvar um almoço.

### 3) Criar o bucket de imagens (se o SQL não criar)
1. Vá em **Storage** → **New bucket** → nome `studio-images` → marque **Public bucket** → Create.
2. As políticas de leitura pública e upload já estão no `schema.sql`. Se der erro de permissão no upload, volte ao SQL Editor e rode só a parte “STORAGE” do `schema.sql`.

### 4) Copiar as chaves para o site
1. No Supabase, vá em **Project Settings → API**.
2. Copie a **Project URL** e a **anon public key**.
3. Na raiz do projeto, copie `config.example.js` para `config.js` e preencha:
   ```js
   window.SUPABASE_CONFIG = {
     url: "https://SEU-PROJETO.supabase.co",
     anonKey: "SUA-ANON-KEY"
   };
   ```
4. **Nunca** coloque a `service_role key` no frontend. Ela só vai, se necessário, nas secrets da Edge Function.

### 5) Publicar o frontend (grátis)
Escolha **uma** opção:

**Vercel (recomendado)**
1. Suba este projeto para o GitHub.
2. Em https://vercel.com → **Add New → Project** → importe o repositório.
3. Deploy. A URL será algo como `https://sobrancelhas-de-ouro.vercel.app` — essa é a URL para colocar no Instagram.

**Netlify**
1. Suba para o GitHub.
2. Em https://app.netlify.com → **Add new site → Import an existing project** → escolha o repositório → Deploy.
3. URL algo como `https://sobrancelhas-de-ouro.netlify.app`.

**GitHub Pages**
1. Suba para o GitHub → **Settings → Pages** → Source: **Deploy from a branch** → branch `main`, pasta `/ (root)`.
2. URL algo como `https://SEU-USUARIO.github.io/sobrancelhas-de-ouro/`.
3. Atenção: no GitHub Pages o acesso ADM é `.../sobrancelhas-de-ouro/#/adm` (com `#`), porque o Pages não reescreve rotas.

> O `vercel.json` e o `netlify.toml` já estão no projeto e fazem o roteamento de `/adm` para o `index.html`.

### 6) Testar o ADM
1. Abra a URL publicada e adicione `/adm` no final.
2. Cadastre 1 serviço de teste (ex.: nome, preço, duração), os horários da semana e o WhatsApp do estúdio na aba **Estúdio**.
3. Volte para a página pública, faça um agendamento de teste como cliente e confirme se ele aparece no painel e na tabela `bookings` do Supabase.
4. Apague o agendamento de teste no painel quando terminar.

### 7) Conectar o Google Agenda

A conta que autoriza é a **dona da agenda onde os eventos vão cair** — no Sobrancelhas de Ouro, a conta da **Beatriz**, não a do Will. O projeto do Google Cloud pode ficar na conta do Will (ele administra); a Beatriz só faz a autorização (passo 7.3). Nenhum segredo vai para chat, arquivo ou commit: só para as **Secrets do Supabase**.

#### 7.1) Google Cloud Console (conta do Will)
1. https://console.cloud.google.com → criar projeto (ex.: `sobrancelhas-de-ouro`).
2. **APIs e serviços → Biblioteca** → ativar **Google Calendar API**.
3. **APIs e serviços → Tela de consentimento OAuth**: tipo **Externo**, nome do app `Sobrancelhas de Ouro`, e-mail de suporte do Will. Em **Escopos**, adicionar só `https://www.googleapis.com/auth/calendar.events` (criar eventos; não lê a agenda dela).
4. **Publicar o app** (status "Em produção"). ⚠️ Se ficar em "Teste", o refresh token **expira em 7 dias** e a sincronização para sozinha. Sem verificação do Google, a Beatriz verá um aviso de "app não verificado" na autorização — é esperado (passo 7.3).
5. **APIs e serviços → Credenciais → Criar credenciais → ID do cliente OAuth**: tipo **Aplicativo da Web**, nome `sobrancelhas-agenda`, em **URIs de redirecionamento autorizados** adicionar exatamente `https://developers.google.com/oauthplayground`. Guardar o **Client ID** e o **Client Secret** gerados.

#### 7.2) Deploy da Edge Function (Supabase)
1. Supabase → projeto `sobrancelhas-de-ouro` → **Edge Functions → Deploy a new function** → nome exato `create-calendar-event` → colar o conteúdo de `supabase/functions/create-calendar-event/index.ts` → Deploy. (Alternativa: `supabase functions deploy create-calendar-event` via CLI.)
2. **Edge Functions → Secrets** → adicionar `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` (do passo 7.1) e `GOOGLE_CALENDAR_ID` = `primary` (agenda principal da Beatriz; se ela preferir uma agenda separada "Sobrancelhas de Ouro" na conta dela, usar o ID dessa agenda, que aparece nas configurações dela no Google Agenda).

#### 7.3) Autorização da Beatriz (único passo dela — gera o refresh token)
1. Abrir https://developers.google.com/oauthplayground **logado na conta da Beatriz** (conferir o avatar/e-mail no canto — se estiver na conta do Will, trocar antes de continuar).
2. Engrenagem (⚙️) → marcar **Use your own OAuth credentials** → colar Client ID e Client Secret do passo 7.1 → Close.
3. No campo de escopo (Step 1), colar `https://www.googleapis.com/auth/calendar.events` → **Authorize APIs**.
4. O Google pede login/confirmação da Beatriz e mostra o aviso de app não verificado: clicar em **Avançado → Acessar Sobrancelhas de Ouro (não seguro)** → **Continuar/Permitir**.
5. De volta ao Playground (Step 2), clicar em **Exchange authorization code for tokens** e copiar o **Refresh token**.
6. Supabase → **Edge Functions → Secrets** → adicionar `GOOGLE_REFRESH_TOKEN` com esse valor. Não mandar o token por chat/WhatsApp; colar direto na tela de Secrets.

#### 7.4) Ligar no painel
1. Painel ADM → aba **Google Agenda** → **Verificar conexão**: tem que mostrar "conectado" (isso grava `calendar_connected` e libera a sincronização dos novos agendamentos).
2. **Sincronizar pendentes**: cria evento para os agendamentos de hoje em diante que estavam "não sincronizado".
3. Teste: fazer um agendamento de teste no site e conferir o evento na agenda da Beatriz; apagar o teste depois.

Se um dia parar de sincronizar com erro `invalid_grant`, o refresh token foi revogado/expirou: repetir o passo 7.3 e trocar a secret. A Beatriz pode revogar quando quiser em https://myaccount.google.com/permissions.

### 8) Colocar a URL no Instagram
1. Copie a URL pública do passo 5.
2. Instagram → perfil → **Editar perfil** → **Links** → cole a URL.
3. Teste o link no celular: ele deve abrir a página de agendamento, sem mostrar nada do painel ADM.

---

## Estrutura de arquivos

```
.
├── index.html                  # Página da cliente + painel ADM (/adm)
├── styles.css                  # Tema dourado, mobile-first
├── app.js                      # Toda a lógica: agendamento, ADM, Supabase, WhatsApp
├── config.example.js           # Copie para config.js e preencha com suas chaves
├── config.js                   # (não versionado) suas chaves — criado por você
├── package.json                # Só para validar a sintaxe JS (não é obrigatório para o deploy)
├── vercel.json                 # Rewrites para /adm na Vercel
├── netlify.toml                # Redirects para /adm no Netlify
├── railway.toml                # Nota: frontend é estático; Railway não é necessário
├── .env.example                # Placeholders VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
├── .gitignore
├── supabase/
│   ├── schema.sql              # Tabelas, índices, RLS, Storage
│   ├── migrations/             # Migrações idempotentes p/ banco existente (001, 002…)
│   ├── seed.sql                # Vazio por design
│   └── functions/
│       └── create-calendar-event/
│           ├── index.ts        # Edge Function do Google Agenda
│           └── deno.json
└── README.md
```

## Tabelas (Supabase Postgres)

| Tabela | Para quê |
|---|---|
| `services` | Procedimentos: nome, preço, duração (min), descrição, imagem do procedimento, itens incluídos, ativo |
| `working_hours` | Horário por dia da semana (0=domingo … 6=sábado): abre, fecha, almoço opcional (`lunch_start_time`/`lunch_end_time`, os dois nulos = sem almoço), fechado |
| `blocked_days` | Dias bloqueados (ex.: feriado, folga) |
| `bookings` | Agendamentos: cliente, serviço, data, hora, status, `calendar_event_id`, `calendar_synced` |
| `clients` | Clientes cadastrados: nome, WhatsApp, CPF (único por WhatsApp) |
| `benefits` | Itens de “O que você recebe”: título, texto, URL da imagem, ordem |
| `settings` | Linha única (id=1): nome do estúdio, tagline, WhatsApp, endereço, Instagram, chave Pix, % do sinal, URL da imagem da capa, Google Agenda conectado / e-mail da conta |

## Endurecendo o acesso ADM (recomendado antes de divulgar)

1. No Supabase, ative **Authentication → Email** e crie um usuário ADM.
2. No `schema.sql`, há um bloco comentado “POLÍTICAS RESTRITAS (Auth)”: troque as políticas abertas de escrita por elas.
3. No `app.js`, a função `isAdminAuthenticated()` já tem o ponto para exigir login Supabase antes de mostrar o painel — basta ligar o Auth e descomentar o trecho indicado.

## Custos

- **Supabase grátis:** 500 MB de banco, 1 GB de arquivos, 2 projetos ativos. Projetos pausam após 1 semana sem uso — basta reativar no painel do Supabase.
- **Vercel / Netlify grátis:** hospedagem do site estático.
- **Google Agenda:** sem custo para criar eventos via API, dentro das cotas do Google Cloud.

## Solução de problemas

| Problema | O que fazer |
|---|---|
| Página abre vazia / sem serviços | Normal até cadastrar no ADM. Abra `/adm`, cadastre serviços e horários. |
| “Configure o Supabase” no topo | Falta o `config.js` ou as chaves estão erradas. Ver passo 4. |
| Upload de imagem falha | O painel tenta o envio 2 vezes e mostra o motivo do erro num aviso (sem apagar o que foi digitado — é só clicar em Salvar de novo). Se o erro for de permissão, verifique se o bucket `studio-images` é público e se as políticas de Storage do `schema.sql` foram executadas. |
| Horário não aparece | Verifique `working_hours` do dia da semana, `blocked_days` e se já existe agendamento naquele horário. |
| Agendamento salvo, mas sem evento no Google Agenda | Normal se o Calendar não estiver configurado. Veja o passo 7; o selo no painel mostra “não sincronizado”. |
| `/adm` dá 404 no GitHub Pages | Use `/#/adm` no GitHub Pages. Na Vercel/Netlify, `/adm` funciona direto. |

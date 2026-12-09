# ChamaAí 📣 — pacote plano de publicação

Vídeo chat estilo roleta (tipo OmeTV) com visual retrô inspirado na era dos
mensageiros clássicos, mas **identidade 100% original**: nome ChamaAí,
mascote megafone sorrindo desenhado em SVG e sons criados via WebAudio.
Nenhum asset, logo ou som da Microsoft/MSN é usado.

Interface em pt-BR, pensada para celular.

Este é o **pacote plano**: só 17 arquivos soltos, sem nenhuma subpasta,
para subir pelo navegador do celular (o upload móvel do GitHub não
preserva pastas).

## Arquivos (subir todos na raiz do repositório)

| Arquivo | Para quê |
|---|---|
| `server.js` | Servidor Node: API, presença, sinalização WebRTC, chat |
| `index.html` | Telas: aviso 18+, login, contatos, radar, vídeo |
| `style.css` | Visual retrô + mascote megafone (SVG) |
| `app.js` | WebRTC, chat, acessórios, sons WebAudio |
| `splash.webp` | Imagem da tela de entrada (ChamaNego) |
| `sticker-oi.webp` | Figurinha do ChamaNego: Oi! |
| `sticker-ououou.webp` | Figurinha do ChamaNego: OU OU OU! |
| `sticker-chama-ai.webp` | Figurinha do ChamaNego: Chama aí! |
| `sticker-to-online.webp` | Figurinha do ChamaNego: Tô online |
| `sticker-saudades.webp` | Figurinha do ChamaNego: Saudades |
| `sticker-kkkk.webp` | Figurinha do ChamaNego: Kkkk |
| `sticker-boa-noite.webp` | Figurinha do ChamaNego: Boa noite |
| `sticker-te-amo.webp` | Figurinha do ChamaNego: Te amo |
| `package.json` | Dependências e comandos (`npm start`) |
| `package-lock.json` | Versões exatas das dependências |
| `render.yaml` | Configura o Render sozinho (Blueprint) |
| `README.md` | Este guia |

O servidor cria a pasta `data/` sozinho na primeira execução para guardar
as contas em `data/db.json`. Não precisa subir pasta nenhuma.

## O que já funciona

- **Contas**: cadastro e login por e-mail + senha (hash com bcrypt, sessão
  com token JWT que expira), apelido, frase de status, foto de exibição,
  status Online/Ausente/Ocupado, sair.
- **Contatos**: adicionar por e-mail, pedido pendente/aceitar/recusar,
  lista com presença em tempo real e o **"o que estou ouvindo"** no status.
- **Radar**: quem opta por aparecer compartilha localização aproximada.
  O servidor **arredonda as coordenadas** e só devolve distância em faixas
  ("menos de 1 km", "1–5 km", "5–20 km"…). Ninguém vê endereço nem
  coordenada exata, e e-mail nunca aparece no radar/aleatório.
- **Vídeo WebRTC real** entre dois navegadores: roleta aleatória com botão
  **Próximo**, chamada direta para contato ou pessoa do radar (com
  toque/aceitar/recusar), câmera local no cantinho, mudo/câmera, encerrar.
- **Acessórios**: chamar atenção (treme a tela do outro + vibra), emoticons,
  chat de texto, compartilhar foto e música (player + "o que estou
  ouvindo"), winks animados, **denunciar** (registrado no servidor) e
  **bloquear** (impede contato, chamada, radar e roleta).
- **Segurança básica**: senha com hash, token com expiração, validação de
  entrada, limites de tamanho e tela de aviso **18+** com regras de uso.
  O servidor serve só `index.html`, `style.css`, `app.js`, `splash.webp` e as figurinhas `sticker-*.webp` — o código do
  servidor e o banco nunca ficam expostos na web.

## Publicar: GitHub + Render (passo a passo)

### 1. Subir os arquivos no GitHub

1. Crie um repositório público chamado `chamaai` em <https://github.com/new>.
2. Dentro dele, toque em **Add file → Upload files**.
3. Selecione os **17 arquivos** deste pacote de uma vez (os arquivos soltos,
   não um `.zip` fechado) e toque em **Commit changes**.

### 2. Hospedar no Render

1. Crie conta gratuita em <https://render.com> (pode entrar com o GitHub).
2. Clique em **New → Blueprint** e conecte o repositório `chamaai`.
3. O arquivo `render.yaml` já configura tudo: serviço web Node, plano
   **Free**, build `npm install`, start `npm start`, health check em
   `/api/health` e a variável `JWT_SECRET` gerada automaticamente.
4. Confirme e aguarde o deploy. O Render entrega uma URL
   `https://chamaai.onrender.com` (ou parecida) com HTTPS — é só
   compartilhar. HTTPS é o que libera câmera/microfone no celular.

> Sem Blueprint também vai: **New → Web Service**, conecte o repositório,
> Runtime **Node**, Build `npm install`, Start `npm start`, plano **Free**,
> e em **Environment** adicione `JWT_SECRET` com um valor longo e aleatório.

## Rodar local (opcional)

Pré-requisito: Node.js 18 ou mais novo.

```bash
npm install
JWT_SECRET=um-segredo-longo npm start
```

Abra <http://localhost:3000>. Navegadores só liberam câmera/microfone em
**HTTPS** ou `localhost`.

## Variáveis de ambiente

| Variável | Para quê |
|---|---|
| `PORT` | Porta do servidor (o Render define sozinho; padrão local 3000) |
| `JWT_SECRET` | Segredo que assina os tokens. **Obrigatório em produção** (o `render.yaml` gera sozinho) |
| `JWT_EXPIRES_IN` | Validade da sessão (padrão `7d`) |
| `TURN_URL` / `TURN_USERNAME` / `TURN_CREDENTIAL` | Servidor TURN para vídeo em redes móveis/restritas (opcional, recomendado) |

## Limitações conhecidas (leia antes de divulgar)

- **Serviço gratuito dorme**: no plano free do Render, o servidor "dorme"
  após um tempo sem uso e a primeira visita demora ~30–60s para acordar.
- **Banco em arquivo JSON**: contas, contatos, bloqueios e denúncias ficam
  em `data/db.json`. No plano free, o disco é **efêmero**: a cada
  deploy/reinício, as contas podem ser apagadas. Serve para testar com a
  galera; para valer, migre para um banco de verdade (Postgres/Mongo).
- **Sem TURN, parte das chamadas falha**: só com STUN, vídeo entre redes
  móveis/restritas pode não conectar. Configure um TURN (Metered e Twilio
  têm planos gratuitos/baratos; ou rode um coturn próprio).
- **Uma sessão por conta**: entrar em outro aparelho derruba a anterior.
- **Moderação é manual**: denúncias ficam registradas para o dono revisar.
  Não há moderação automática de vídeo — por isso o aviso 18+, denunciar e
  bloquear são essenciais. Nunca divulgue para menores.

Stack: Node.js + Express + `ws` + `bcryptjs` + `jsonwebtoken`.
Só JavaScript puro, sem build nativo — hospeda fácil em serviço gratuito.

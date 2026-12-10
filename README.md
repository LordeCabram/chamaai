# ChamaAí 📣 — pacote plano de publicação

Vídeo chat estilo roleta (tipo OmeTV) com visual retrô inspirado na era dos
mensageiros clássicos, mas **identidade 100% original**: nome ChamaAí,
mascote megafone sorrindo desenhado em SVG e sons criados via WebAudio.
Nenhum asset, logo ou som da Microsoft/MSN é usado.

Interface em pt-BR, pensada para celular.

Este é o **pacote plano**: só 275 arquivos soltos, sem nenhuma subpasta,
para subir pelo navegador do celular (o upload móvel do GitHub não
preserva pastas).

## Arquivos (subir todos na raiz do repositório)

| Arquivo | Para quê |
|---|---|
| `server.js` | Servidor Node: API, presença, sinalização WebRTC, chat |
| `index.html` | Telas: aviso 18+, login, contatos, radar, vídeo |
| `style.css` | Visual retrô + mascote megafone (SVG) |
| `app.js` | WebRTC, chat, acessórios, sons WebAudio |
| `sw.js` | Service worker: notificações 🔔 + instalável 📲 (sem cache; preparado p/ push) |
| `manifest.webmanifest` | Manifesto do aplicativo instalável (PWA): nome, tema, ícones |
| `icon-192.png` | Ícone do aplicativo 192×192 (ChamaNego) |
| `icon-512.png` | Ícone do aplicativo 512×512 (ChamaNego) |
| `icon-maskable-512.png` | Ícone maskable 512×512 (recorte redondo do Android) |
| `apple-touch-icon.png` | Ícone 180×180 para tela inicial do iPhone |
| `splash.webp` | Imagem da tela de entrada (ChamaNego) |
| `sticker-oi.webp` | Figurinha do ChamaNego: Oi! |
| `sticker-ououou.webp` | Figurinha do ChamaNego: OU OU OU! |
| `sticker-chama-ai.webp` | Figurinha do ChamaNego: Chama aí! |
| `sticker-to-online.webp` | Figurinha do ChamaNego: Tô online |
| `sticker-saudades.webp` | Figurinha do ChamaNego: Saudades |
| `sticker-kkkk.webp` | Figurinha do ChamaNego: Kkkk |
| `sticker-boa-noite.webp` | Figurinha do ChamaNego: Boa noite |
| `sticker-te-amo.webp` | Figurinha do ChamaNego: Te amo |
| `sticker-futebol-gol.webp` | Figurinha do kit Futebol e memes (livre): gol |
| `sticker-futebol-rapidez.webp` | Figurinha do kit Futebol e memes (livre): rapidez |
| `sticker-futebol-trofeu.webp` | Figurinha do kit Futebol e memes (livre): trofeu |
| `sticker-futebol-apita-falta.webp` | Figurinha do kit Futebol e memes (livre): apita-falta |
| `sticker-futebol-gato-rindo.webp` | Figurinha do kit Futebol e memes (livre): gato-rindo |
| `sticker-futebol-cachorro-tranquilo.webp` | Figurinha do kit Futebol e memes (livre): cachorro-tranquilo |
| `sticker-futebol-sapo-pensando.webp` | Figurinha do kit Futebol e memes (livre): sapo-pensando |
| `sticker-futebol-chama-todo-mundo.webp` | Figurinha do kit Futebol e memes (livre): chama-todo-mundo |
| `sticker-gato-rindo.webp` | Figurinha do kit Gato (nível 2): rindo |
| `sticker-gato-apaixonado.webp` | Figurinha do kit Gato (nível 2): apaixonado |
| `sticker-gato-bravo.webp` | Figurinha do kit Gato (nível 2): bravo |
| `sticker-gato-soneca.webp` | Figurinha do kit Gato (nível 2): soneca |
| `sticker-gato-de-boa.webp` | Figurinha do kit Gato (nível 2): de-boa |
| `sticker-gato-consegui.webp` | Figurinha do kit Gato (nível 2): consegui |
| `sticker-gato-nao-aguento.webp` | Figurinha do kit Gato (nível 2): nao-aguento |
| `sticker-gato-te-amo.webp` | Figurinha do kit Gato (nível 2): te-amo |
| `sticker-cachorro-de-boa.webp` | Figurinha do kit Cachorro (nível 3): de-boa |
| `sticker-cachorro-rindo.webp` | Figurinha do kit Cachorro (nível 3): rindo |
| `sticker-cachorro-apaixonado.webp` | Figurinha do kit Cachorro (nível 3): apaixonado |
| `sticker-cachorro-nao-perturba.webp` | Figurinha do kit Cachorro (nível 3): nao-perturba |
| `sticker-cachorro-soneca.webp` | Figurinha do kit Cachorro (nível 3): soneca |
| `sticker-cachorro-gol.webp` | Figurinha do kit Cachorro (nível 3): gol |
| `sticker-cachorro-lanche.webp` | Figurinha do kit Cachorro (nível 3): lanche |
| `sticker-cachorro-te-amo.webp` | Figurinha do kit Cachorro (nível 3): te-amo |
| `sticker-sapo-pensando.webp` | Figurinha do kit Sapo (nível 4): pensando |
| `sticker-sapo-kkkk.webp` | Figurinha do kit Sapo (nível 4): kkkk |
| `sticker-sapo-apaixonado.webp` | Figurinha do kit Sapo (nível 4): apaixonado |
| `sticker-sapo-saco-cheio.webp` | Figurinha do kit Sapo (nível 4): saco-cheio |
| `sticker-sapo-soninho.webp` | Figurinha do kit Sapo (nível 4): soninho |
| `sticker-sapo-opa.webp` | Figurinha do kit Sapo (nível 4): opa |
| `sticker-sapo-consegui.webp` | Figurinha do kit Sapo (nível 4): consegui |
| `sticker-sapo-te-adoro.webp` | Figurinha do kit Sapo (nível 4): te-adoro |
| `sticker-menina-oi.webp` | Figurinha do kit Menina (nível 3): oi |
| `sticker-menina-bom-dia.webp` | Figurinha do kit Menina (nível 3): bom-dia |
| `sticker-menina-boa-noite.webp` | Figurinha do kit Menina (nível 3): boa-noite |
| `sticker-menina-te-amo.webp` | Figurinha do kit Menina (nível 3): te-amo |
| `sticker-menina-chorando.webp` | Figurinha do kit Menina (nível 3): chorando |
| `sticker-menina-ta-bom.webp` | Figurinha do kit Menina (nível 3): ta-bom |
| `sticker-menina-ok.webp` | Figurinha do kit Menina (nível 3): ok |
| `sticker-menina-entendi.webp` | Figurinha do kit Menina (nível 3): entendi |
| `sticker-menina-to-brava.webp` | Figurinha do kit Menina (nível 3): to-brava |
| `sticker-menina-vergonha.webp` | Figurinha do kit Menina (nível 3): vergonha |
| `sticker-menina-por-favor.webp` | Figurinha do kit Menina (nível 3): por-favor |
| `sticker-menina-obrigada.webp` | Figurinha do kit Menina (nível 3): obrigada |
| `sticker-menina-saudade.webp` | Figurinha do kit Menina (nível 3): saudade |
| `sticker-menina-delicia.webp` | Figurinha do kit Menina (nível 3): delicia |
| `sticker-menina-kkkkk.webp` | Figurinha do kit Menina (nível 3): kkkkk |
| `sticker-menina-sono.webp` | Figurinha do kit Menina (nível 3): sono |
| `sticker-menina-cafe.webp` | Figurinha do kit Menina (nível 3): cafe |
| `sticker-menina-estudando.webp` | Figurinha do kit Menina (nível 3): estudando |
| `sticker-menina-desculpa.webp` | Figurinha do kit Menina (nível 3): desculpa |
| `sticker-menina-consegui.webp` | Figurinha do kit Menina (nível 3): consegui |
| `sticker-japao-chorando.webp` | Figurinha da pasta paga 🇯🇵 Japão (R$ 4,99 a pasta): chorando |
| `sticker-japao-alegre.webp` | Figurinha da pasta paga 🇯🇵 Japão (R$ 4,99 a pasta): alegre |
| `sticker-japao-autoestima.webp` | Figurinha da pasta paga 🇯🇵 Japão (R$ 4,99 a pasta): autoestima |
| `sticker-japao-beijo.webp` | Figurinha da pasta paga 🇯🇵 Japão (R$ 4,99 a pasta): beijo |
| `sticker-japao-apaixonada.webp` | Figurinha da pasta paga 🇯🇵 Japão (R$ 4,99 a pasta): apaixonada |
| `sticker-japao-brava.webp` | Figurinha da pasta paga 🇯🇵 Japão (R$ 4,99 a pasta): brava |
| `sticker-japao-vergonha.webp` | Figurinha da pasta paga 🇯🇵 Japão (R$ 4,99 a pasta): vergonha |
| `sticker-japao-coracao.webp` | Figurinha da pasta paga 🇯🇵 Japão (R$ 4,99 a pasta): coracao |
| `sticker-tailandia-chorando.webp` | Figurinha da pasta paga 🇹🇭 Tailândia (R$ 4,99 a pasta): chorando |
| `sticker-tailandia-alegre.webp` | Figurinha da pasta paga 🇹🇭 Tailândia (R$ 4,99 a pasta): alegre |
| `sticker-tailandia-autoestima.webp` | Figurinha da pasta paga 🇹🇭 Tailândia (R$ 4,99 a pasta): autoestima |
| `sticker-tailandia-beijo.webp` | Figurinha da pasta paga 🇹🇭 Tailândia (R$ 4,99 a pasta): beijo |
| `sticker-tailandia-apaixonada.webp` | Figurinha da pasta paga 🇹🇭 Tailândia (R$ 4,99 a pasta): apaixonada |
| `sticker-tailandia-brava.webp` | Figurinha da pasta paga 🇹🇭 Tailândia (R$ 4,99 a pasta): brava |
| `sticker-tailandia-vergonha.webp` | Figurinha da pasta paga 🇹🇭 Tailândia (R$ 4,99 a pasta): vergonha |
| `sticker-tailandia-coracao.webp` | Figurinha da pasta paga 🇹🇭 Tailândia (R$ 4,99 a pasta): coracao |
| `sticker-vietna-chorando.webp` | Figurinha da pasta paga 🇻🇳 Vietnã (R$ 4,99 a pasta): chorando |
| `sticker-vietna-alegre.webp` | Figurinha da pasta paga 🇻🇳 Vietnã (R$ 4,99 a pasta): alegre |
| `sticker-vietna-autoestima.webp` | Figurinha da pasta paga 🇻🇳 Vietnã (R$ 4,99 a pasta): autoestima |
| `sticker-vietna-beijo.webp` | Figurinha da pasta paga 🇻🇳 Vietnã (R$ 4,99 a pasta): beijo |
| `sticker-vietna-apaixonada.webp` | Figurinha da pasta paga 🇻🇳 Vietnã (R$ 4,99 a pasta): apaixonada |
| `sticker-vietna-brava.webp` | Figurinha da pasta paga 🇻🇳 Vietnã (R$ 4,99 a pasta): brava |
| `sticker-vietna-vergonha.webp` | Figurinha da pasta paga 🇻🇳 Vietnã (R$ 4,99 a pasta): vergonha |
| `sticker-vietna-coracao.webp` | Figurinha da pasta paga 🇻🇳 Vietnã (R$ 4,99 a pasta): coracao |
| `sticker-filipinas-chorando.webp` | Figurinha da pasta paga 🇵🇭 Filipinas (R$ 4,99 a pasta): chorando |
| `sticker-filipinas-alegre.webp` | Figurinha da pasta paga 🇵🇭 Filipinas (R$ 4,99 a pasta): alegre |
| `sticker-filipinas-autoestima.webp` | Figurinha da pasta paga 🇵🇭 Filipinas (R$ 4,99 a pasta): autoestima |
| `sticker-filipinas-beijo.webp` | Figurinha da pasta paga 🇵🇭 Filipinas (R$ 4,99 a pasta): beijo |
| `sticker-filipinas-apaixonada.webp` | Figurinha da pasta paga 🇵🇭 Filipinas (R$ 4,99 a pasta): apaixonada |
| `sticker-filipinas-brava.webp` | Figurinha da pasta paga 🇵🇭 Filipinas (R$ 4,99 a pasta): brava |
| `sticker-filipinas-vergonha.webp` | Figurinha da pasta paga 🇵🇭 Filipinas (R$ 4,99 a pasta): vergonha |
| `sticker-filipinas-coracao.webp` | Figurinha da pasta paga 🇵🇭 Filipinas (R$ 4,99 a pasta): coracao |
| `sticker-coreia-chorando.webp` | Figurinha da pasta paga 🇰🇷 Coreia (R$ 4,99 a pasta): chorando |
| `sticker-coreia-alegre.webp` | Figurinha da pasta paga 🇰🇷 Coreia (R$ 4,99 a pasta): alegre |
| `sticker-coreia-autoestima.webp` | Figurinha da pasta paga 🇰🇷 Coreia (R$ 4,99 a pasta): autoestima |
| `sticker-coreia-beijo.webp` | Figurinha da pasta paga 🇰🇷 Coreia (R$ 4,99 a pasta): beijo |
| `sticker-coreia-apaixonada.webp` | Figurinha da pasta paga 🇰🇷 Coreia (R$ 4,99 a pasta): apaixonada |
| `sticker-coreia-brava.webp` | Figurinha da pasta paga 🇰🇷 Coreia (R$ 4,99 a pasta): brava |
| `sticker-coreia-vergonha.webp` | Figurinha da pasta paga 🇰🇷 Coreia (R$ 4,99 a pasta): vergonha |
| `sticker-coreia-coracao.webp` | Figurinha da pasta paga 🇰🇷 Coreia (R$ 4,99 a pasta): coracao |
| `sticker-china-chorando.webp` | Figurinha da pasta paga 🇨🇳 China (R$ 4,99 a pasta): chorando |
| `sticker-china-alegre.webp` | Figurinha da pasta paga 🇨🇳 China (R$ 4,99 a pasta): alegre |
| `sticker-china-autoestima.webp` | Figurinha da pasta paga 🇨🇳 China (R$ 4,99 a pasta): autoestima |
| `sticker-china-beijo.webp` | Figurinha da pasta paga 🇨🇳 China (R$ 4,99 a pasta): beijo |
| `sticker-china-apaixonada.webp` | Figurinha da pasta paga 🇨🇳 China (R$ 4,99 a pasta): apaixonada |
| `sticker-china-brava.webp` | Figurinha da pasta paga 🇨🇳 China (R$ 4,99 a pasta): brava |
| `sticker-china-vergonha.webp` | Figurinha da pasta paga 🇨🇳 China (R$ 4,99 a pasta): vergonha |
| `sticker-china-coracao.webp` | Figurinha da pasta paga 🇨🇳 China (R$ 4,99 a pasta): coracao |
| `sticker-indonesia-chorando.webp` | Figurinha da pasta paga 🇮🇩 Indonésia (R$ 4,99 a pasta): chorando |
| `sticker-indonesia-alegre.webp` | Figurinha da pasta paga 🇮🇩 Indonésia (R$ 4,99 a pasta): alegre |
| `sticker-indonesia-autoestima.webp` | Figurinha da pasta paga 🇮🇩 Indonésia (R$ 4,99 a pasta): autoestima |
| `sticker-indonesia-beijo.webp` | Figurinha da pasta paga 🇮🇩 Indonésia (R$ 4,99 a pasta): beijo |
| `sticker-indonesia-apaixonada.webp` | Figurinha da pasta paga 🇮🇩 Indonésia (R$ 4,99 a pasta): apaixonada |
| `sticker-indonesia-brava.webp` | Figurinha da pasta paga 🇮🇩 Indonésia (R$ 4,99 a pasta): brava |
| `sticker-indonesia-vergonha.webp` | Figurinha da pasta paga 🇮🇩 Indonésia (R$ 4,99 a pasta): vergonha |
| `sticker-indonesia-coracao.webp` | Figurinha da pasta paga 🇮🇩 Indonésia (R$ 4,99 a pasta): coracao |
| `sticker-brasil-chorando.webp` | Figurinha da pasta paga 🇧🇷 Brasil (R$ 4,99 a pasta): chorando |
| `sticker-brasil-alegre.webp` | Figurinha da pasta paga 🇧🇷 Brasil (R$ 4,99 a pasta): alegre |
| `sticker-brasil-autoestima.webp` | Figurinha da pasta paga 🇧🇷 Brasil (R$ 4,99 a pasta): autoestima |
| `sticker-brasil-beijo.webp` | Figurinha da pasta paga 🇧🇷 Brasil (R$ 4,99 a pasta): beijo |
| `sticker-brasil-apaixonada.webp` | Figurinha da pasta paga 🇧🇷 Brasil (R$ 4,99 a pasta): apaixonada |
| `sticker-brasil-brava.webp` | Figurinha da pasta paga 🇧🇷 Brasil (R$ 4,99 a pasta): brava |
| `sticker-brasil-vergonha.webp` | Figurinha da pasta paga 🇧🇷 Brasil (R$ 4,99 a pasta): vergonha |
| `sticker-brasil-coracao.webp` | Figurinha da pasta paga 🇧🇷 Brasil (R$ 4,99 a pasta): coracao |
| `sticker-mexico-chorando.webp` | Figurinha da pasta paga 🇲🇽 México (R$ 4,99 a pasta): chorando |
| `sticker-mexico-alegre.webp` | Figurinha da pasta paga 🇲🇽 México (R$ 4,99 a pasta): alegre |
| `sticker-mexico-autoestima.webp` | Figurinha da pasta paga 🇲🇽 México (R$ 4,99 a pasta): autoestima |
| `sticker-mexico-beijo.webp` | Figurinha da pasta paga 🇲🇽 México (R$ 4,99 a pasta): beijo |
| `sticker-mexico-apaixonada.webp` | Figurinha da pasta paga 🇲🇽 México (R$ 4,99 a pasta): apaixonada |
| `sticker-mexico-brava.webp` | Figurinha da pasta paga 🇲🇽 México (R$ 4,99 a pasta): brava |
| `sticker-mexico-vergonha.webp` | Figurinha da pasta paga 🇲🇽 México (R$ 4,99 a pasta): vergonha |
| `sticker-mexico-coracao.webp` | Figurinha da pasta paga 🇲🇽 México (R$ 4,99 a pasta): coracao |
| `sticker-eua-chorando.webp` | Figurinha da pasta paga 🇺🇸 EUA (R$ 4,99 a pasta): chorando |
| `sticker-eua-alegre.webp` | Figurinha da pasta paga 🇺🇸 EUA (R$ 4,99 a pasta): alegre |
| `sticker-eua-autoestima.webp` | Figurinha da pasta paga 🇺🇸 EUA (R$ 4,99 a pasta): autoestima |
| `sticker-eua-beijo.webp` | Figurinha da pasta paga 🇺🇸 EUA (R$ 4,99 a pasta): beijo |
| `sticker-eua-apaixonada.webp` | Figurinha da pasta paga 🇺🇸 EUA (R$ 4,99 a pasta): apaixonada |
| `sticker-eua-brava.webp` | Figurinha da pasta paga 🇺🇸 EUA (R$ 4,99 a pasta): brava |
| `sticker-eua-vergonha.webp` | Figurinha da pasta paga 🇺🇸 EUA (R$ 4,99 a pasta): vergonha |
| `sticker-eua-coracao.webp` | Figurinha da pasta paga 🇺🇸 EUA (R$ 4,99 a pasta): coracao |
| `sticker-mongolia-chorando.webp` | Figurinha da pasta paga 🇲🇳 Mongólia (R$ 4,99 a pasta): chorando |
| `sticker-mongolia-alegre.webp` | Figurinha da pasta paga 🇲🇳 Mongólia (R$ 4,99 a pasta): alegre |
| `sticker-mongolia-autoestima.webp` | Figurinha da pasta paga 🇲🇳 Mongólia (R$ 4,99 a pasta): autoestima |
| `sticker-mongolia-beijo.webp` | Figurinha da pasta paga 🇲🇳 Mongólia (R$ 4,99 a pasta): beijo |
| `sticker-mongolia-apaixonada.webp` | Figurinha da pasta paga 🇲🇳 Mongólia (R$ 4,99 a pasta): apaixonada |
| `sticker-mongolia-brava.webp` | Figurinha da pasta paga 🇲🇳 Mongólia (R$ 4,99 a pasta): brava |
| `sticker-mongolia-vergonha.webp` | Figurinha da pasta paga 🇲🇳 Mongólia (R$ 4,99 a pasta): vergonha |
| `sticker-mongolia-coracao.webp` | Figurinha da pasta paga 🇲🇳 Mongólia (R$ 4,99 a pasta): coracao |
| `sticker-chile-chorando.webp` | Figurinha da pasta paga 🇨🇱 Chile (R$ 4,99 a pasta): chorando |
| `sticker-chile-alegre.webp` | Figurinha da pasta paga 🇨🇱 Chile (R$ 4,99 a pasta): alegre |
| `sticker-chile-autoestima.webp` | Figurinha da pasta paga 🇨🇱 Chile (R$ 4,99 a pasta): autoestima |
| `sticker-chile-beijo.webp` | Figurinha da pasta paga 🇨🇱 Chile (R$ 4,99 a pasta): beijo |
| `sticker-chile-apaixonada.webp` | Figurinha da pasta paga 🇨🇱 Chile (R$ 4,99 a pasta): apaixonada |
| `sticker-chile-brava.webp` | Figurinha da pasta paga 🇨🇱 Chile (R$ 4,99 a pasta): brava |
| `sticker-chile-vergonha.webp` | Figurinha da pasta paga 🇨🇱 Chile (R$ 4,99 a pasta): vergonha |
| `sticker-chile-coracao.webp` | Figurinha da pasta paga 🇨🇱 Chile (R$ 4,99 a pasta): coracao |
| `sticker-brasil-menino-chorando.webp` | Figurinha da pasta paga 🇧🇷 Brasil 🧢 (R$ 4,99 a pasta): chorando |
| `sticker-brasil-menino-alegre.webp` | Figurinha da pasta paga 🇧🇷 Brasil 🧢 (R$ 4,99 a pasta): alegre |
| `sticker-brasil-menino-autoestima.webp` | Figurinha da pasta paga 🇧🇷 Brasil 🧢 (R$ 4,99 a pasta): autoestima |
| `sticker-brasil-menino-beijo.webp` | Figurinha da pasta paga 🇧🇷 Brasil 🧢 (R$ 4,99 a pasta): beijo |
| `sticker-brasil-menino-apaixonado.webp` | Figurinha da pasta paga 🇧🇷 Brasil 🧢 (R$ 4,99 a pasta): apaixonado |
| `sticker-brasil-menino-bravo.webp` | Figurinha da pasta paga 🇧🇷 Brasil 🧢 (R$ 4,99 a pasta): bravo |
| `sticker-brasil-menino-vergonha.webp` | Figurinha da pasta paga 🇧🇷 Brasil 🧢 (R$ 4,99 a pasta): vergonha |
| `sticker-brasil-menino-coracao.webp` | Figurinha da pasta paga 🇧🇷 Brasil 🧢 (R$ 4,99 a pasta): coracao |
| `sticker-japao-menino-chorando.webp` | Figurinha da pasta paga 🇯🇵 Japão 🧢 (R$ 4,99 a pasta): chorando |
| `sticker-japao-menino-alegre.webp` | Figurinha da pasta paga 🇯🇵 Japão 🧢 (R$ 4,99 a pasta): alegre |
| `sticker-japao-menino-autoestima.webp` | Figurinha da pasta paga 🇯🇵 Japão 🧢 (R$ 4,99 a pasta): autoestima |
| `sticker-japao-menino-beijo.webp` | Figurinha da pasta paga 🇯🇵 Japão 🧢 (R$ 4,99 a pasta): beijo |
| `sticker-japao-menino-apaixonado.webp` | Figurinha da pasta paga 🇯🇵 Japão 🧢 (R$ 4,99 a pasta): apaixonado |
| `sticker-japao-menino-bravo.webp` | Figurinha da pasta paga 🇯🇵 Japão 🧢 (R$ 4,99 a pasta): bravo |
| `sticker-japao-menino-vergonha.webp` | Figurinha da pasta paga 🇯🇵 Japão 🧢 (R$ 4,99 a pasta): vergonha |
| `sticker-japao-menino-coracao.webp` | Figurinha da pasta paga 🇯🇵 Japão 🧢 (R$ 4,99 a pasta): coracao |
| `sticker-tailandia-menino-chorando.webp` | Figurinha da pasta paga 🇹🇭 Tailândia 🧢 (R$ 4,99 a pasta): chorando |
| `sticker-tailandia-menino-alegre.webp` | Figurinha da pasta paga 🇹🇭 Tailândia 🧢 (R$ 4,99 a pasta): alegre |
| `sticker-tailandia-menino-autoestima.webp` | Figurinha da pasta paga 🇹🇭 Tailândia 🧢 (R$ 4,99 a pasta): autoestima |
| `sticker-tailandia-menino-beijo.webp` | Figurinha da pasta paga 🇹🇭 Tailândia 🧢 (R$ 4,99 a pasta): beijo |
| `sticker-tailandia-menino-apaixonado.webp` | Figurinha da pasta paga 🇹🇭 Tailândia 🧢 (R$ 4,99 a pasta): apaixonado |
| `sticker-tailandia-menino-bravo.webp` | Figurinha da pasta paga 🇹🇭 Tailândia 🧢 (R$ 4,99 a pasta): bravo |
| `sticker-tailandia-menino-vergonha.webp` | Figurinha da pasta paga 🇹🇭 Tailândia 🧢 (R$ 4,99 a pasta): vergonha |
| `sticker-tailandia-menino-coracao.webp` | Figurinha da pasta paga 🇹🇭 Tailândia 🧢 (R$ 4,99 a pasta): coracao |
| `sticker-vietna-menino-chorando.webp` | Figurinha da pasta paga 🇻🇳 Vietnã 🧢 (R$ 4,99 a pasta): chorando |
| `sticker-vietna-menino-alegre.webp` | Figurinha da pasta paga 🇻🇳 Vietnã 🧢 (R$ 4,99 a pasta): alegre |
| `sticker-vietna-menino-autoestima.webp` | Figurinha da pasta paga 🇻🇳 Vietnã 🧢 (R$ 4,99 a pasta): autoestima |
| `sticker-vietna-menino-beijo.webp` | Figurinha da pasta paga 🇻🇳 Vietnã 🧢 (R$ 4,99 a pasta): beijo |
| `sticker-vietna-menino-apaixonado.webp` | Figurinha da pasta paga 🇻🇳 Vietnã 🧢 (R$ 4,99 a pasta): apaixonado |
| `sticker-vietna-menino-bravo.webp` | Figurinha da pasta paga 🇻🇳 Vietnã 🧢 (R$ 4,99 a pasta): bravo |
| `sticker-vietna-menino-vergonha.webp` | Figurinha da pasta paga 🇻🇳 Vietnã 🧢 (R$ 4,99 a pasta): vergonha |
| `sticker-vietna-menino-coracao.webp` | Figurinha da pasta paga 🇻🇳 Vietnã 🧢 (R$ 4,99 a pasta): coracao |
| `sticker-coreia-menino-chorando.webp` | Figurinha da pasta paga 🇰🇷 Coreia 🧢 (R$ 4,99 a pasta): chorando |
| `sticker-coreia-menino-alegre.webp` | Figurinha da pasta paga 🇰🇷 Coreia 🧢 (R$ 4,99 a pasta): alegre |
| `sticker-coreia-menino-autoestima.webp` | Figurinha da pasta paga 🇰🇷 Coreia 🧢 (R$ 4,99 a pasta): autoestima |
| `sticker-coreia-menino-beijo.webp` | Figurinha da pasta paga 🇰🇷 Coreia 🧢 (R$ 4,99 a pasta): beijo |
| `sticker-coreia-menino-apaixonado.webp` | Figurinha da pasta paga 🇰🇷 Coreia 🧢 (R$ 4,99 a pasta): apaixonado |
| `sticker-coreia-menino-bravo.webp` | Figurinha da pasta paga 🇰🇷 Coreia 🧢 (R$ 4,99 a pasta): bravo |
| `sticker-coreia-menino-vergonha.webp` | Figurinha da pasta paga 🇰🇷 Coreia 🧢 (R$ 4,99 a pasta): vergonha |
| `sticker-coreia-menino-coracao.webp` | Figurinha da pasta paga 🇰🇷 Coreia 🧢 (R$ 4,99 a pasta): coracao |
| `sticker-china-menino-chorando.webp` | Figurinha da pasta paga 🇨🇳 China 🧢 (R$ 4,99 a pasta): chorando |
| `sticker-china-menino-alegre.webp` | Figurinha da pasta paga 🇨🇳 China 🧢 (R$ 4,99 a pasta): alegre |
| `sticker-china-menino-autoestima.webp` | Figurinha da pasta paga 🇨🇳 China 🧢 (R$ 4,99 a pasta): autoestima |
| `sticker-china-menino-beijo.webp` | Figurinha da pasta paga 🇨🇳 China 🧢 (R$ 4,99 a pasta): beijo |
| `sticker-china-menino-apaixonado.webp` | Figurinha da pasta paga 🇨🇳 China 🧢 (R$ 4,99 a pasta): apaixonado |
| `sticker-china-menino-bravo.webp` | Figurinha da pasta paga 🇨🇳 China 🧢 (R$ 4,99 a pasta): bravo |
| `sticker-china-menino-vergonha.webp` | Figurinha da pasta paga 🇨🇳 China 🧢 (R$ 4,99 a pasta): vergonha |
| `sticker-china-menino-coracao.webp` | Figurinha da pasta paga 🇨🇳 China 🧢 (R$ 4,99 a pasta): coracao |
| `sticker-halloween-vampiro.webp` | Figurinha da pasta 🎃 Halloween (missão, nível 4): vampiro |
| `sticker-halloween-vampira.webp` | Figurinha da pasta 🎃 Halloween (missão, nível 4): vampira |
| `sticker-halloween-bruxa.webp` | Figurinha da pasta 🎃 Halloween (missão, nível 4): bruxa |
| `sticker-halloween-mago.webp` | Figurinha da pasta 🎃 Halloween (missão, nível 4): mago |
| `sticker-halloween-fantasma.webp` | Figurinha da pasta 🎃 Halloween (missão, nível 4): fantasma |
| `sticker-halloween-abobora.webp` | Figurinha da pasta 🎃 Halloween (missão, nível 4): abobora |
| `sticker-halloween-esqueleto.webp` | Figurinha da pasta 🎃 Halloween (missão, nível 4): esqueleto |
| `sticker-halloween-lobisomem.webp` | Figurinha da pasta 🎃 Halloween (missão, nível 4): lobisomem |
| `sticker-natal-papai-noel.webp` | Figurinha da pasta sazonal 🎄 Natal (grátis de 24 a 28 de dezembro): papai-noel |
| `sticker-natal-mamae-noel.webp` | Figurinha da pasta sazonal 🎄 Natal (grátis de 24 a 28 de dezembro): mamae-noel |
| `sticker-natal-duende.webp` | Figurinha da pasta sazonal 🎄 Natal (grátis de 24 a 28 de dezembro): duende |
| `sticker-natal-duenda.webp` | Figurinha da pasta sazonal 🎄 Natal (grátis de 24 a 28 de dezembro): duenda |
| `sticker-natal-rena.webp` | Figurinha da pasta sazonal 🎄 Natal (grátis de 24 a 28 de dezembro): rena |
| `sticker-natal-boneco-de-neve.webp` | Figurinha da pasta sazonal 🎄 Natal (grátis de 24 a 28 de dezembro): boneco-de-neve |
| `sticker-natal-arvore.webp` | Figurinha da pasta sazonal 🎄 Natal (grátis de 24 a 28 de dezembro): arvore |
| `sticker-natal-presente.webp` | Figurinha da pasta sazonal 🎄 Natal (grátis de 24 a 28 de dezembro): presente |
| `sticker-ano-novo-brindando-juntos.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): brindando-juntos |
| `sticker-ano-novo-tudo-novo.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): tudo-novo |
| `sticker-ano-novo-meia-noite.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): meia-noite |
| `sticker-ano-novo-que-venha.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): que-venha |
| `sticker-ano-novo-uvas.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): uvas |
| `sticker-ano-novo-amor.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): amor |
| `sticker-ano-novo-taca-dourada.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): taca-dourada |
| `sticker-ano-novo-2027.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): 2027 |
| `sticker-ano-novo-chama-a-virada.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): chama-a-virada |
| `sticker-ano-novo-festa-boa.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): festa-boa |
| `sticker-ano-novo-juntos-na-virada.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): juntos-na-virada |
| `sticker-ano-novo-surpresa.webp` | Figurinha da pasta sazonal 🥂 Ano Novo (grátis de 26 de dezembro a 2 de janeiro): surpresa |
| `sticker-heroi-voz-do-bairro.webp` | Figurinha animada da pasta 🦸 Heróis (amostra grátis, sem nome na arte): voz-do-bairro |
| `sticker-heroi-brasa.webp` | Figurinha animada da pasta 🦸 Heróis (paga R$ 4,99 a pasta, sem nome na arte): brasa |
| `sticker-heroi-glacial.webp` | Figurinha animada da pasta 🦸 Heróis (paga R$ 4,99 a pasta, sem nome na arte): glacial |
| `sticker-heroi-volta.webp` | Figurinha animada da pasta 🦸 Heróis (paga R$ 4,99 a pasta, sem nome na arte): volta |
| `sticker-heroi-vigia.webp` | Figurinha animada da pasta 🦸 Heróis (paga R$ 4,99 a pasta, sem nome na arte): vigia |
| `sticker-heroi-flora.webp` | Figurinha animada da pasta 🦸 Heróis (paga R$ 4,99 a pasta, sem nome na arte): flora |
| `sticker-heroi-rocha.webp` | Figurinha animada da pasta 🦸 Heróis (paga R$ 4,99 a pasta, sem nome na arte): rocha |
| `sticker-heroi-ventania.webp` | Figurinha animada da pasta 🦸 Heróis (paga R$ 4,99 a pasta, sem nome na arte): ventania |
| `sticker-signo-aries.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): áries |
| `sticker-signo-touro.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): touro |
| `sticker-signo-gemeos.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): gêmeos |
| `sticker-signo-cancer.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): câncer |
| `sticker-signo-leao.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): leão |
| `sticker-signo-virgem.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): virgem |
| `sticker-signo-libra.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): libra |
| `sticker-signo-escorpiao.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): escorpião |
| `sticker-signo-sagitario.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): sagitário |
| `sticker-signo-capricornio.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): capricórnio |
| `sticker-signo-aquario.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): aquário |
| `sticker-signo-peixes.webp` | Figurinha realista ✨ Signos por unidade (R$ 1,99 cada; presente no aniversário): peixes |
| `premium-coroa-dourada.webp` | Emoji Premium animado: Coroa Dourada |
| `premium-chama-viva.webp` | Emoji Premium animado: Chama Viva |
| `premium-coracao-neon.webp` | Emoji Premium animado: Coração Neon |
| `premium-risada-gigante.webp` | Emoji Premium animado: Risada Gigante |
| `premium-estrela-diamante.webp` | Emoji Premium animado: Estrela Diamante |
| `premium-megafone-ouro.webp` | Emoji Premium animado: Megafone de Ouro |
| `premium-gol-chamas.webp` | Emoji Premium animado: Gol em Chamas |
| `premium-gato-gold.webp` | Emoji Premium animado: Gato Gold |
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
  O servidor serve só `index.html`, `style.css`, `app.js`, `splash.webp` as figurinhas `sticker-*.webp` e os emojis premium `premium-*.webp` — o código do
  servidor e o banco nunca ficam expostos na web.

## Publicar: GitHub + Render (passo a passo)

### 1. Subir os arquivos no GitHub

1. Crie um repositório público chamado `chamaai` em <https://github.com/new>.
2. Dentro dele, toque em **Add file → Upload files**.
3. Selecione os **275 arquivos** deste pacote de uma vez (os arquivos soltos,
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

# Imagens e ícones do app

Registro da origem e da licença de cada imagem distribuída com o WinSmartHome. Toda imagem nova deve entrar aqui antes do commit, e só entra se a licença permitir redistribuição (ex.: CC0, MIT, Apache 2.0 ou autoria própria).

| Arquivo | O que é | Origem | Licença |
|---|---|---|---|
| `src/components/CategoryArt.tsx` | Ilustrações por categoria: lâmpada, plafon, abajur, fita LED, tomada, filtro de linha, interruptor, ar-condicionado, cortina, ventilador, sensor de porta, sensor de presença, termômetro, câmera e purificador | Desenhadas para o projeto (SVG em código, 2026-12-20) | Autoria própria, mesma licença do projeto |
| `assets/device-generic.png` | Imagem genérica de aparelho, usada quando não há ilustração da categoria | Projeto | Mesma licença do projeto |
| `assets/house/*` | Casa 3D da aba Casa: base apagada, silhueta, 12 camadas de luz e `rooms.json` com as regiões | Pacote fornecido pelo dono do projeto (`WinSmartHome-Casa-Assets.zip`, 2026-12-23), sem alterações | Mesma licença do projeto |
| `assets/plan-2d.webp` | Planta 2D da aba Casa | Fornecida pelo dono do projeto, gerada por IA (ChatGPT, 2026-12-23); recortada e com as paredes clareadas | Mesma licença do projeto |
| `assets/icon.png`, `assets/logo-full.webp`, `src-tauri/icons/*` | Logo e ícones do app | Projeto | Mesma licença do projeto |
| Ícones da interface (`lucide-react`) | Ícones de botões e menus | Pacote npm lucide-react | ISC |
| Imagens dos aparelhos Tuya | Carregadas em tempo de execução de images.tuyaus.com | Tuya, não distribuídas com o app | Não aplicável (não redistribuídas) |

Observação: o projeto ainda não tem arquivo LICENSE (item da Fase 5 do ROADMAP). "Mesma licença do projeto" passa a valer quando ela for definida.

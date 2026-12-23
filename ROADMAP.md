# Roadmap: WinSmartHome

Alternativa open source à Alexa para desktop. Funcionalidades validadas em 2026-12-19.

## Fase 1: Controle completo de dispositivos
- [x] Brilho em % por voz e slider ("luz da sala em 50%", "aumenta a luz")
- [x] Cor da luz por voz (cores em vários idiomas) e seletor de cor
- [x] Temperatura do branco (quente ↔ fria)
- [x] Cenas/efeitos suportados pela lâmpada ("modo festa", "modo leitura")
- [x] Cenas de fitas dreamcolor (dreamlight_scene_mode) com catálogo próprio e cópia da cena atual
- [x] Cenas da fita por voz ("modo aurora na fita"), incluindo cenas salvas
- [x] Editor de padrões próprios para fitas (cores, quantidade, modo, velocidade, brilho, segmentos e direção), além do que o Smart Life oferece (falta testar na fita os modos além do fluxo e os bits de segmento e direção)
- [x] IA criando padrões de fita a partir de pedidos em linguagem natural, com prévia e confirmação
- [x] Painel de detalhes do dispositivo com todos os controles (inclui controles extras genéricos lidos da API: som, oscilação, trava, timer)
- [x] Grupos/cômodos (aba Casa), "apaga a sala"
- [x] Aba Casa com planta 3D e 2D, cômodos e aparelhos posicionados e luz de cada cômodo conforme o estado real
- [x] Consultar estado ("a luz da sala está ligada?")
- [x] Ar-condicionado / termostato ("ar em 22 graus")
- [x] Cortina em % ("abre a cortina pela metade")

- [x] Pareamento Tuya pelo PC (modo AP, seleção em duas etapas e detecção de redes abertas no Windows em português) ou pelo celular
- [x] Exclusão Tuya com confirmação e limpeza dos cômodos
- [x] Exibir recusas da Tuya e repetir leituras após falha de conexão e atualizar a lista ao final do pareamento
- [x] Seleção visual de aparelhos nos cômodos e pareamento em segundo plano com status global
- [x] Imagens genéricas por categoria (lâmpada, abajur, tomada, interruptor, ar-condicionado, cortina, ventilador, sensor e câmera): SVGs próprios, licenças em docs/ASSETS.md
- [x] Simular recepção UDP e recuperação HTTP com lâmpada virtual local
- [ ] Validar pareamento, exclusão e novo pareamento em aparelho real e concluir testes físicos da Fase 1

## Fase 1.5: Outras marcas (novos conectores em pausa)
- [x] LG ThinQ (token pessoal): ar-condicionado com liga/desliga, temperatura, modo e vento (ordem dos comandos, liga antes de ajustar, repetição no erro 2302, oscilação)
- [ ] Samsung SmartThings — listar dispositivos e consultar estados com acesso de leitura antes de habilitar comandos. Usar OAuth para acesso contínuo.
- [ ] Google Home — avaliar acesso no Windows ou via ponte
- [ ] Philips Hue, TP-Link Tapo/Kasa, Sonoff/eWeLink (rede local)
- [ ] Xiaomi, Govee, Shelly, Yeelight, WiZ
- [ ] Home Assistant como ponte opcional
- [ ] Matter

## Fase 2: Onboarding e assistente (em andamento)
- [x] Guia inicial de contas, voz, Ollama e preferências
- [x] Sugestões de iluminação via Ollama com confirmação (energia, brilho e modos estáticos)
- [x] Perguntas avulsas ao Ollama instalado via /api/generate
- [x] Instalar, iniciar e desinstalar o Ollama e escolher, baixar e remover modelos pelo app (falta teste real)
- [x] Whisper sob demanda e encerrado junto com o app (economia de ~500 MB por processo)
- [x] Onboarding na primeira abertura: Tuya → voz → IA → voz falada → preferências
- [x] Resposta falada com Piper (neural, offline, voz por idioma), opcional, baixável
- [x] IA opcional: Ollama local (padrão) ou Gemini / Groq com chave gratuita
- [x] Provedores pagos opcionais: ChatGPT (OpenAI) e Claude (Anthropic), com chave do usuário
- [x] IA interpreta comandos em linguagem natural e entende pedidos livres ("clima de cinema na sala") e responde perguntas gerais
- [x] Hora e data
- [x] Clima atual e previsão (Open-Meteo, sem chave)
- [x] Notícias por RSS configurável, resumidas pela IA

- [x] Internacionalização da interface: idioma do sistema por padrão, troca manual, PT-BR, EN, ES, ZH, RU, IT, FR, DE e outros comuns

## Fase 3: Rotinas e tempo
- [x] Editor visual de rotinas (página Rotinas)
- [x] Gatilho por frase ("boa noite")
- [x] Gatilho por horário e dias da semana
- [x] Gatilho por nascer/pôr do sol (localização configurável)
- [x] Gatilho por sensor Tuya (polling, ~2 a 5 s de atraso)
- [x] Ações de PC em rotinas (abrir apps, volume, bloquear tela)
- [x] Passo "esperar X" entre ações
- [x] Executar cenas criadas no Smart Life
- [x] Timer, alarme, lembretes
- [x] Timer em dispositivo ("desliga a TV em 30 minutos")

## Fase 4: PC, mídia e organização
- [x] Controle de mídia do Windows (pausa, próxima, volume)
- [x] Spotify pelas teclas de mídia do Windows (sem API nem login, por decisão do usuário; buscar música por nome fica de fora)
- [x] Comandos do PC: abrir apps, bloquear, desligar/reiniciar com confirmação, modo silencioso
- [x] Listas de compras e tarefas por voz (pt, en, es, fr, de e it) e na página Listas
- [x] Histórico de comandos (página Listas, até 300 entradas)

## Fase 5: Open source e outras plataformas
- [ ] Licença, guia de contribuição, CI e releases automáticas
- [ ] Builds para macOS e Linux

## Validação Tuya
- [x] Cliente experimental TuyaOpen AP sem PIN com simulação TLS local
- [ ] Validar com firmware físico e definir distribuição do runtime para Windows

## Funcionalidades futuras (anotadas)

- [x] Atualização automática pelo GitHub (código e workflow prontos; falta gerar a chave, pôr a chave pública no tauri.conf.json e publicar a primeira release, ver docs/RELEASES.md): o app consulta as releases do GitHub, baixa e instala a versão nova em segundo plano e se atualiza sem ação do usuário. Opção nas Configurações para desativar. Logs de verificação, download (progresso em marcos de 10%), instalação e falha.
- [x] Instalador (NSIS, pasta data com config, logs, voice, ollama/app, ollama/models, downloads e temp; ver docs/RELEASES.md): o usuário escolhe a pasta de instalação. Dentro dela, uma estrutura de subpastas para tudo o que o app baixa (modelos de IA, Ollama, Whisper, vozes, logs etc.), para o usuário saber exatamente onde cada coisa fica no PC.
- [x] Desinstalador: remove o app e oferece apagar as pastas de downloads.
- [x] Registro no Windows: o app aparece em "Adicionar ou remover programas" (Aplicativos instalados), com desinstalação por lá.

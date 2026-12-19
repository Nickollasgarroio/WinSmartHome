# Roadmap: WinSmartHome

Alternativa open source à Alexa para desktop. Funcionalidades validadas em 2026-12-19.

## Fase 1: Controle completo de dispositivos
- [ ] Brilho em % por voz e slider ("luz da sala em 50%", "aumenta a luz")
- [ ] Cor da luz por voz (cores em vários idiomas) e seletor de cor
- [ ] Temperatura do branco (quente ↔ fria)
- [ ] Cenas/efeitos suportados pela lâmpada ("modo festa", "modo leitura")
- [ ] Painel de detalhes do dispositivo com todos os controles
- [ ] Grupos/cômodos (aba Casa), "apaga a sala"
- [ ] Consultar estado ("a luz da sala está ligada?")
- [ ] Ar-condicionado / termostato ("ar em 22 graus")
- [ ] Cortina em % ("abre a cortina pela metade")

## Fase 1.5: Outras marcas (conectores)
- [x] LG ThinQ (token pessoal): ar-condicionado com liga/desliga, temperatura, modo e vento
- [ ] Samsung SmartThings
- [ ] Google (Assistant SDK, comandos em texto)
- [ ] Philips Hue, TP-Link Tapo/Kasa, Sonoff/eWeLink (rede local)
- [ ] Xiaomi, Govee, Shelly, Yeelight, Wiz
- [ ] Home Assistant como ponte opcional
- [ ] Matter

## Fase 2: Onboarding e assistente
- [ ] Onboarding na primeira abertura: Tuya → voz → IA → voz falada → preferências
- [ ] Resposta falada com Piper (neural, offline, voz por idioma), opcional, baixável
- [ ] IA opcional: Ollama local (padrão) ou Gemini / Groq com chave gratuita
- [ ] IA entende pedidos livres ("clima de cinema na sala") e responde perguntas gerais
- [ ] Hora e data
- [ ] Clima atual e previsão (Open-Meteo, sem chave)
- [ ] Notícias por RSS configurável, resumidas pela IA

## Fase 3: Rotinas e tempo
- [ ] Editor visual de rotinas
- [ ] Gatilho por frase ("boa noite")
- [ ] Gatilho por horário e dias da semana
- [ ] Gatilho por nascer/pôr do sol (localização configurável)
- [ ] Gatilho por sensor Tuya (polling, ~2 a 5 s de atraso)
- [ ] Ações de PC em rotinas (abrir apps, volume, bloquear tela)
- [ ] Passo "esperar X" entre ações
- [ ] Executar cenas criadas no Smart Life
- [ ] Timer, alarme, lembretes
- [ ] Timer em dispositivo ("desliga a TV em 30 minutos")

## Fase 4: PC, mídia e organização
- [ ] Controle de mídia do Windows (pausa, próxima, volume)
- [ ] Spotify: "toca X no Spotify" (login opcional; reprodução exige Premium)
- [ ] Comandos do PC: abrir apps, bloquear, desligar/reiniciar com confirmação, modo silencioso
- [ ] Listas de compras e tarefas por voz
- [ ] Histórico de comandos

## Fase 5: Open source e outras plataformas
- [ ] Licença, guia de contribuição, CI e releases automáticas
- [ ] Builds para macOS e Linux

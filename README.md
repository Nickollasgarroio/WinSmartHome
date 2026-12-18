# WinSmartHome

Assistente de casa inteligente para desktop (Windows primeiro, depois macOS e Linux), feito com **Tauri 2 + React + Rust**.

## Recursos (v0.1)
- Ícone na bandeja: fechar a janela só esconde o app; o menu da bandeja tem **Sair**
- Atalho global configurável (padrão `Ctrl+Shift+Space`) para abrir o assistente
- Integração direta com a **Tuya Cloud** (lista dispositivos, liga/desliga, cortinas)
- Comandos em português: "acenda as luzes da sala", "desligue a tomada do quarto", "apague todas as luzes"
- **Voz offline** (Vosk): palavra-chave configurável (padrão "assistente") + comando. Ex: *"assistente, apague a luz do quarto"*.
  O motor e o modelo pt-BR (~40 MB) são baixados pelo app em Configurações → Voz e ficam em `%APPDATA%\com.winsmarthome.app\voice`

## Configurar a Tuya
1. Crie uma conta em https://platform.tuya.com → **Cloud → Development → Create Cloud Project** (data center: *Western America* para o Brasil).
2. Em **Devices → Link App Account**, escaneie o QR code com o app Smart Life/Tuya.
3. Copie **Access ID** e **Access Secret** (aba Overview) para a tela de Configurações do app.

## Desenvolvimento
```bash
npm install
npm run tauri dev      # roda o app
npm run typecheck
npm run tauri build    # gera instalador (.msi / .exe)
```

Configuração salva em `%APPDATA%\com.winsmarthome.app\config.json`.

## Próximos passos
- Seleção de microfone e sensibilidade
- Brilho/cor por voz ("luz da sala em 50%")
- Alexa / Google como integrações opcionais
- Guardar o secret no Cofre de Credenciais do Windows

# Releases, instalador e atualização automática

## Instalador (NSIS)

- `npm run tauri build` gera `src-tauri/target/release/bundle/nsis/WinSmartHome_<versão>_x64-setup.exe`.
- Instalação por usuário (`installMode: currentUser`), sem pedir administrador. A tela "Pasta de instalação" deixa o usuário escolher onde instalar (padrão: `%LOCALAPPDATA%\WinSmartHome`).
- O instalador é traduzido (inglês, português do Brasil, espanhol, francês, alemão, italiano, russo, chinês simplificado e japonês) conforme o idioma do Windows.
- O app aparece em "Configurações > Aplicativos > Aplicativos instalados" (Adicionar ou remover programas) e pode ser desinstalado por lá.
- Hooks em `src-tauri/windows/installer-hooks.nsh`.

### Estrutura de pastas da instalação

```
<pasta escolhida>\
  WinSmartHome.exe
  uninstall.exe
  data\
    config\        config.json, rotinas (schedule.json)
    logs\          arquivos de log
    voice\         Vosk, Whisper (motor e modelos), Piper e vozes
    ollama\app\    programa Ollama instalado pelo app
    ollama\models\ modelos de IA do Ollama (OLLAMA_MODELS)
    downloads\     instaladores baixados (temporários)
    temp\          arquivos temporários (áudio da fala)
```

- O app usa `data` quando a pasta existe ao lado do executável e aceita escrita (`src-tauri/src/paths.rs`). Sem ela (modo dev) ou sem permissão, usa as pastas antigas do AppData e as padrão do Ollama.
- Primeira execução instalada: copia a configuração antiga do AppData, move os arquivos de voz (se for o mesmo disco; senão segue usando a pasta antiga) e mantém modelos do Ollama já baixados em `%USERPROFILE%\.ollama\models` para não baixar de novo. Um Ollama já instalado na pasta padrão continua sendo usado.
- O caminho de cada pasta é registrado no log ao abrir o app (fonte `paths`).

### Desinstalador

- Remove o app, os atalhos e o registro em "Aplicativos instalados".
- Pergunta (padrão "Não") se deve apagar também `data` (modelos, Ollama, Whisper, vozes, configurações e logs). Se sim, roda antes o desinstalador do Ollama instalado em `data\ollama\app`.
- Em atualização ou reinstalação (modo silencioso) os dados são mantidos.
- A caixa padrão do Tauri "Apagar dados do aplicativo" apaga as pastas antigas do AppData.

## Atualização automática

- Plugin `tauri-plugin-updater`, módulo `src-tauri/src/updater.rs`.
- Cada push no `main` gera e publica uma versão nova (mudanças só em `.md` e `docs/` não geram). Os apps instalados a recebem sozinhos.
- Verifica 15 segundos após abrir e a cada hora, baixa em segundo plano (progresso no log a cada 10%) e instala quando a janela principal está na bandeja ou minimizada. O instalador roda em modo `passive` (só uma barra de progresso, sem perguntas) e reabre o app.
- Configurações > Geral: opção "Atualizar automaticamente pelo GitHub" (ligada por padrão) e botão "Verificar agora". Com a opção desligada, o botão só informa se há versão nova.
- Rodapé do menu lateral: versão instalada, "Atualizar para", "Verificar atualizações" e "Outras versões". "Atualizar" instala na hora. Escolher uma versão anterior desliga a atualização automática.
- Só o app instalado pelo instalador se atualiza. Em `npm run tauri dev` o app apenas avisa que há versão nova.
- Endpoint em `src-tauri/tauri.conf.json` (`plugins.updater.endpoints`): `https://github.com/Nickollasgarroio/WinSmartHome/releases/latest/download/latest.json`. Ajuste se o repositório tiver outro dono ou nome.

### 1. Gerar a chave de assinatura (uma vez)

```powershell
npm run tauri signer generate -- -w "$env:USERPROFILE\.tauri\winsmarthome-updater.key"
```

- Guarde a chave privada (`winsmarthome-updater.key`) e a senha fora do repositório (gerenciador de senhas). Sem elas não é possível publicar atualizações que os apps já instalados aceitem.
- Copie o conteúdo de `winsmarthome-updater.key.pub` (chave pública) para `plugins.updater.pubkey` em `src-tauri/tauri.conf.json`, no lugar de `REPLACE_WITH_UPDATER_PUBLIC_KEY`. A chave pública pode ficar no repositório.
- `.gitignore` bloqueia `*.key` e `*.key.pub`.

### 2. Segredos no GitHub

Em Settings > Secrets and variables > Actions do repositório:

- `TAURI_SIGNING_PRIVATE_KEY`: conteúdo do arquivo `winsmarthome-updater.key`.
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: a senha escolhida.

### 3. Publicar uma versão

1. Faça push (ou merge) no `main`. O workflow `.github/workflows/release.yml` compila no Windows, assina e publica a release com o instalador, a assinatura `.sig` e o `latest.json`.
2. A versão é X.Y do `package.json` mais o número da execução do workflow (ex.: `0.1.12`), aplicada por `scripts/release-version.mjs`. Para mudar X.Y, altere `package.json`. Não renomeie o workflow: o número recomeçaria e os apps não veriam as versões novas.
3. As novidades mostradas no app são os títulos dos commits desde a versão anterior.
4. Para publicar sem push: aba Actions > release > Run workflow.
5. O repositório precisa ser público, porque o app baixa as versões sem login.

### Build local

- `npm run tauri build` sem a chave funciona (o `tauri.conf.json` não liga `createUpdaterArtifacts`), mas o instalador gerado não serve para o atualizador.
- Para assinar localmente: defina `TAURI_SIGNING_PRIVATE_KEY` (caminho ou conteúdo da chave) e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` na sessão e rode `npm run tauri build -- --config src-tauri/tauri.release.conf.json`. Nunca grave esses valores em arquivos do repositório.

### Formato do latest.json (gerado pelo workflow)

```json
{
  "version": "0.2.0",
  "notes": "...",
  "pub_date": "2026-12-19T00:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<conteúdo do .sig>",
      "url": "https://github.com/<dono>/WinSmartHome/releases/download/v0.2.0/WinSmartHome_0.2.0_x64-setup.exe"
    }
  }
}
```

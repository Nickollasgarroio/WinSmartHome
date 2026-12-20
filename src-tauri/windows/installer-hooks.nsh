; Hooks do instalador NSIS do WinSmartHome (bundle.windows.nsis.installerHooks).
; Instalação: cria a estrutura de pastas de dados dentro da pasta escolhida pelo usuário.
; Desinstalação: pergunta se deve apagar também as pastas de downloads (data).
; Textos por idioma do instalador ($LANGUAGE), com inglês como padrão.

!macro WSH_DATA_DIRS
  CreateDirectory "$INSTDIR\data"
  CreateDirectory "$INSTDIR\data\config"
  CreateDirectory "$INSTDIR\data\logs"
  CreateDirectory "$INSTDIR\data\voice"
  CreateDirectory "$INSTDIR\data\ollama"
  CreateDirectory "$INSTDIR\data\ollama\app"
  CreateDirectory "$INSTDIR\data\ollama\models"
  CreateDirectory "$INSTDIR\data\downloads"
  CreateDirectory "$INSTDIR\data\temp"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro WSH_DATA_DIRS
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Atualização ou reinstalação (silenciosa): mantém os dados
  IfSilent wsh_keep_data
  StrCmp $UpdateMode 1 wsh_keep_data
  IfFileExists "$INSTDIR\data\*.*" 0 wsh_keep_data

  StrCpy $R9 "Also delete the downloaded files and data (AI models, Ollama, Whisper, voices, settings and logs) in:$\r$\n$INSTDIR\data ?"
  StrCmp $LANGUAGE 1046 0 +2
    StrCpy $R9 "Apagar também os arquivos baixados e os dados (modelos de IA, Ollama, Whisper, vozes, configurações e logs) em:$\r$\n$INSTDIR\data ?"
  StrCmp $LANGUAGE 1034 0 +2
    StrCpy $R9 "¿Eliminar también los archivos descargados y los datos (modelos de IA, Ollama, Whisper, voces, ajustes y registros) en:$\r$\n$INSTDIR\data ?"
  StrCmp $LANGUAGE 1036 0 +2
    StrCpy $R9 "Supprimer aussi les fichiers téléchargés et les données (modèles d'IA, Ollama, Whisper, voix, paramètres et journaux) dans :$\r$\n$INSTDIR\data ?"
  StrCmp $LANGUAGE 1031 0 +2
    StrCpy $R9 "Auch die heruntergeladenen Dateien und Daten (KI-Modelle, Ollama, Whisper, Stimmen, Einstellungen und Protokolle) löschen in:$\r$\n$INSTDIR\data ?"
  StrCmp $LANGUAGE 1040 0 +2
    StrCpy $R9 "Eliminare anche i file scaricati e i dati (modelli di IA, Ollama, Whisper, voci, impostazioni e log) in:$\r$\n$INSTDIR\data ?"
  StrCmp $LANGUAGE 1049 0 +2
    StrCpy $R9 "Удалить также загруженные файлы и данные (модели ИИ, Ollama, Whisper, голоса, настройки и журналы) в:$\r$\n$INSTDIR\data ?"
  StrCmp $LANGUAGE 2052 0 +2
    StrCpy $R9 "同时删除已下载的文件和数据（AI 模型、Ollama、Whisper、语音、设置和日志）？位置：$\r$\n$INSTDIR\data"
  StrCmp $LANGUAGE 1041 0 +2
    StrCpy $R9 "ダウンロードしたファイルとデータ（AI モデル、Ollama、Whisper、音声、設定、ログ）も削除しますか？場所：$\r$\n$INSTDIR\data"

  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$R9" /SD IDNO IDNO wsh_keep_data
    ; Ollama instalado pelo app tem desinstalador próprio (remove o registro dele no Windows)
    IfFileExists "$INSTDIR\data\ollama\app\unins000.exe" 0 +2
      ExecWait '"$INSTDIR\data\ollama\app\unins000.exe" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART'
    RMDir /r "$INSTDIR\data"
    RMDir "$INSTDIR"
  wsh_keep_data:
!macroend

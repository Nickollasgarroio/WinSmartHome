# WinSmartHome: regras do projeto

## Texto
- NUNCA usar travessões (— ou –), em nenhum texto: interface, logs, comentários, documentação, commits e respostas. Substitua por vírgula, dois-pontos, ponto ou parênteses.

## Logs
- Tudo o que o código executa deve gerar log pelo módulo `log` (Rust) ou `log_frontend` (interface): início, fim e falha de instalações, downloads, processos iniciados ou encerrados, mudanças de status e comandos enviados.
- Todo progresso em % deve ser registrado no log, em marcos de 10% (e 100% ao concluir), além do evento para a interface.
- Mensagens de log sem credenciais, senhas, tokens ou chaves.

## Idiomas
- O app deve ser multilíngue: interface, mensagens, erros, assistente e voz. O idioma padrão é o do sistema, com troca manual nas configurações.
- Suportar ao menos português (Brasil), inglês, espanhol, chinês (simplificado), russo, italiano, francês, alemão e outros idiomas comuns.
- Nenhum texto visível fixo no código: usar chaves de tradução, com fallback para inglês.
- Exceção: logs são escritos apenas em inglês e não são traduzidos.

## Continuidade obrigatória em todos os chats

- No início de cada chat, antes de trabalhar no projeto, leia as 10 entradas mais recentes de `contexto_atual.md` na raiz do repositório. Cada título de nível 3 (###) inicia uma entrada. Se houver menos de 10, leia todas.
- Se essas entradas não cobrirem o assunto do chat, pesquise no restante do arquivo e leia as entradas anteriores e as seções pertinentes até recuperar o contexto necessário.
- Durante o trabalho, registre o pedido, o que está em andamento, decisões, alterações, verificações, limitações e próximos passos. Acrescente uma entrada datada ao fim do histórico e atualize-a a cada etapa relevante e antes de encerrar o chat. Preserve o histórico e mantenha o resumo atual coerente.
- `contexto_atual.md` é um arquivo local (está no `.gitignore`): nunca faça commit, push ou upload dele. Se ele não existir no ambiente, avise o usuário e siga sem ele.
- Nunca registre credenciais, senhas, tokens ou chaves privadas.

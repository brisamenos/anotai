# Cardápio de Mesa (app Android do tablet)

Deixa o tablet só com o cardápio de mesa da loja (totem.html), em tela cheia.

- Abre sozinho quando o tablet liga (depois de liberar a permissão que o app pede na primeira vez).
- A tela não apaga enquanto o app estiver aberto.
- Primeira vez: digite o código da loja (o mesmo do link, depois de slug=) ou cole o link do tablet, e uma senha.
- Menu do dono: tocar 5 vezes seguidas no canto de cima, à esquerda, e digitar a senha.
  Lá dá para recarregar, trocar a loja, girar a tela, fixar o app (ninguém sai do cardápio),
  trocar a senha, abrir as configurações do Android e fechar o app.
- Voltar não fecha o app. Sem internet, mostra um aviso e volta sozinho.
- Todo dia às 4h recarrega o cardápio para pegar as atualizações do sistema.
- Links de fora (WhatsApp, Instagram) não abrem no tablet.
- Opcional: escolher o app como "tela inicial" do tablet; aí o botão Início sempre volta para o cardápio.

## Gerar um .apk novo

Mudou algo nesta pasta e enviou para o GitHub: a aba "Actions" roda o
"Gerar app do tablet" sozinha (uns 5 minutos). Com a chave nos segredos do
GitHub (MESA_KEYSTORE_B64 e MESA_KEY_PASS), o estimafood-mesa.apk assinado
entra na raiz do projeto; depois do Deploy, o tablet baixa em /app-tablet.
A chave de assinatura NÃO fica no repositório (ele é público). Sem a mesma
chave, o tablet não aceita atualizar o app por cima.

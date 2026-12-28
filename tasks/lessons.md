# Lições

## Integração da landing pública

- **Pattern:** renderizar conteúdo de apresentação no servidor e manter apenas
  a comparação demonstrativa em um componente cliente.
- **Pattern:** limitar o CSS ao contêiner da landing. O diálogo em portal
  também recebe esse contêiner para herdar os tokens sem alterar outras telas.
- **Context:** rotas reais são `/auth/register` e `/auth/login`. Não carregar
  para o projeto os avisos de acesso pendente da prévia HTML.
- **Pattern:** usar `next/image` com WebP local e as fontes do layout, sem
  incorporar novamente as fontes e imagens em base64.
- **Gotcha:** testes de conteúdo isolam o CSS importado; o carregamento de
  PostCSS da aplicação não é necessário nesse contrato de teste.
- **Accessibility:** manter acesso por teclado à tabela com rolagem horizontal
  e usar o diálogo compartilhado para foco, Escape e fechamento.
- **Verification:** 248 testes aprovados, typecheck e build Next.js concluídos.
  Lint dos arquivos alterados limpo; lint global aponta JSONs de `.impeccable`.
- **Gotcha:** abrir o Next.js de desenvolvimento por `127.0.0.1` bloqueou HMR
  e fontes pela validação de origem. Usar `http://localhost:3150`, o endereço
  canônico do servidor, restaurou a hidratação sem mudar `allowedDevOrigins`.

- **Context:** a landing usa a paleta azul aprovada no chat, com Geist e Geist
  Mono. Seus tokens são locais; a identidade global da aplicação não é alterada.

## Telas de acesso

- **Pattern:** o layout de `/auth` compartilha fotografia, marca e composição;
  os formulários mantêm seus próprios estados, validações e Server Actions.
- **Context:** login, cadastro e ativação usam o modelo fotográfico azul aprovado.
  O cadastro apresenta a próxima lista de compras, sem promessas de economia.
- **Accessibility:** associar o código de ativação ao `id` do InputOTP; manter
  seis posições visíveis, foco azul e campos de 16px no celular.
- **Performance:** a imagem aprovada foi convertida para WebP de aproximadamente
  70 KB e é servida localmente com `next/image`.

## Revisão import → pedido (2026-12-21)

- **🐛 Gotcha:** SheetJS converte "12,50" em 1250 ao ler CSV sem `raw: true`. Ler como texto e
  interpretar pt-BR em `parseCellNumber`; célula numérica real nunca passa por regra de texto.
- **🐛 Gotcha:** o limite de 3 colunas desenhadas não pode decidir o vencedor da linha; calcular
  vencedor, resumo e filtros sobre todos os fornecedores ligados e usar o limite só para desenhar.
- **🐛 Gotcha:** o formato real da resposta (`body.upload.errors`) divergia do mock do teste; mocks devem
  copiar a forma da rota real.
- **⚡ Performance:** um UPDATE por item dentro de `$transaction` interativa estoura o prazo de 5 s;
  usar número fixo de comandos (updateMany + um UPDATE ... FROM unnest).
- **🔒 Security:** escopo do Pedido é a agência dona (`PreOrder.representativeId`), além do fornecedor
  representado; nunca devolver `error.message` ao cliente (erro de negócio tipado, o resto vira 500 genérico).
- **🧠 Context:** o banco local e o remoto ficam como estão por decisão do dono; correções não os alteram.

## Lote de pedidos e backfill de comparação (2026-12-26)

- **📐 Pattern:** mudar o significado de um agregado armazenado (`Comparison.bestPriceTotal` passou de soma
  de preços unitários para Σ preço × quantidade) exige migration de backfill idempotente que recalcula a
  partir das linhas de origem. Testar o SQL em transação com rollback: aqui 47 de 56 comparações mudaram e a
  segunda execução mudou 0.
- **🐛 Gotcha:** a migration de backfill roda no build, antes de o código novo atender. Uma comparação criada
  pelo código antigo nessa janela mantém o valor antigo; rodar o mesmo SQL de novo após o corte.
- **⚡ Performance:** um endpoint em lote que faz um loop por linha dentro de uma transação transforma o
  limite de linhas num limite de tempo. Trocar por operações baseadas em conjunto (uma leitura, um UPDATE
  condicional, um UPDATE de itens) e manter a guarda de concorrência no `WHERE` do UPDATE; linhas que não
  batem com o esperado viram 409 e a transação inteira volta.
- **🔒 Security:** o corpo de erro nomeia uma linha (`failedPreOrderId`) só em falha de domínio (403, 409).
  Falha de infraestrutura responde 500 genérico, sem id e sem `error.message`.
- **🐛 Gotcha:** um fake de teste que implementa o próprio rollback prova só o fake. Afirmar que toda escrita
  passa pelo cliente da transação e nenhuma pelo cliente global.
- **🧠 Context:** `bun run build` roda `prisma migrate deploy` no banco remoto; para verificar o build use
  `./node_modules/.bin/next build`. Agentes paralelos na mesma árvore de trabalho precisam de listas de
  arquivos disjuntas e de um único dono para `node_modules`.

## Desvínculo de fornecedor e isolamento da carteira (2026-12-27)

- 🔒 Linha de carteira dá à agência o vínculo comercial, não o direito de criar login. Convite (usuário + código de ativação) só para empresa cliente criada na própria requisição; para cliente existente, só o vínculo. Antes, uma agência com uma linha qualquer entrava como o comprador em duas chamadas.
- 🔒 Quem controla o e-mail de acesso controla a conta: código de ativação e "reenviar código" vão para ele. E-mail, nome e telefone do usuário do comprador e o CNPJ já gravado só mudam pelo admin. Recusa antes de qualquer consulta, para a resposta não revelar se o e-mail tem conta.
- 🔒 Escopo por fornecedor não isola agências: várias representam o mesmo fornecedor. Toda leitura ou escrita de carteira por agência filtra por `representativeCompanyId` E vínculo atual (`carteiraScopeWhere`). Em totais, o que pertence à agência é o par fornecedor×cliente, não o cliente.
- 📐 Regra de leitura separada da de escrita: histórico de Pedidos por `representativeId` (`preOrderReadScopeWhere`); responder exige também o vínculo atual. Afrouxar leitura nunca reaproveita a função de escrita.
- 📐 "Saí" e "fui removida" são iguais sem marcador no banco: revínculo de fornecedor existente fica só com o admin enquanto não houver esse marcador.
- 🐛 Correção de segurança abre caminho vizinho: reatribuir linha de carteira órfã na adição pela agência virou tomada de conta. Três revisões adversariais seguidas acharam um caminho novo cada; rodar revisão depois de cada correção, não só no fim.
- 🐛 Prisma com `adapter-pg` reporta deadlock em query crua como `P2010` com `meta.driverAdapterError.cause.originalCode` = `40P01`; só `P2034` não basta.
- 🐛 Prisma carrega relações irmãs em paralelo na conexão única da transação interativa: aviso `client.query() when the client is already executing a query` (removido no pg 9). Dentro da transação, uma relação por leitura.
- 🐛 `revalidatePath` para rota extinta falha em silêncio (`/dashboard/compare` → `/client/compare`).
- 🐛 WebKit transforma requisição abortada pela navegação em `pageerror`; `networkidle` retorna cedo após navegação client-side. Esperar a rede assentar (sem requisição pendente por 500 ms) antes do próximo `goto`.
- ⚡ Cache em memória: chave precisa do escopo de quem lê (comprador + fornecedores), senão oferta de fornecedor desvinculado sobrevive minutos. Invalidação vale só para a instância atual.
- 🧠 Guarda de "banco local" por regex aceita `?host=remoto`; interpretar a URL e recusar `host`/`hostaddr`/`port` na query (`scripts/lib/local-db.cjs`).

## Importação de lista por link de catálogo (2026-12-28)

- 📐 Catálogo Isthmus (D-Mix) é HTML estático: leitor fixo por regex em `src/lib/services/catalog-link/`, sem IA e sem navegador. Cada plataforma nova = um leitor novo + um host na lista permitida.
- 🔒 Download de URL informada pelo usuário: só `https`, host exato na lista, caminho `/marketingcatalogo/*.html`, sem redirecionamento, 20 s, 10 MB, `</html>` obrigatório. Autorização (papel + fornecedor representado) antes de qualquer download.
- 🔒 `imageUrl` só de hosts permitidos; `sourceUrl` (página do produto) pode apontar para qualquer site `https`, então não vai para o comprador.
- 🐛 Promoção "a partir de N itens" vinha gravada no produto e sobrevivia a uma planilha posterior com preço novo. A planilha agora zera `promoMinQuantity`/`promoLabel`.
- 🐛 Importação por link e por planilha do mesmo fornecedor ao mesmo tempo duplicavam códigos: trava por fornecedor (`pg_try_advisory_xact_lock`) + recusa 409 se houver envio `PROCESSING` recente.
- 🧠 Prévia e importação baixam o catálogo duas vezes; a tela envia `expectedProducts` e o servidor recusa (409) se o total mudou.
- 🧠 Lista vinda de link não tem `unit`. O spec `product-price-unit` abria a primeira linha da lista do admin e quebrou com o catálogo no banco; passou a buscar o produto do seed pelo nome. Asserções inalteradas.
- ⚡ 2.260 produtos: pré-carga por código em blocos + `createMany` + atualização em lote, uma transação. Importação real local: ~0,6 s.

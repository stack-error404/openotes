# Openotes

App de notas estilo Obsidian para iPhone e PC.
Stack: PWA em TypeScript + Svelte + Vite, CodeMirror 6, Supabase. Tauri depois, mesmo código.

## Produto
- Notas em Markdown, com [[links]], backlinks, anexos e busca.
- Funciona offline e sincroniza ao voltar a conexão, sem perder edições em conflito.

## Gráfico
- Notas são pontos, links são linhas.
- Modo Cérebro (padrão): as notas preenchem a silhueta de um cérebro visto de lado, cada pasta em uma região.
- Modo Livre: posição definida só pelas ligações.
- Botão alterna entre os dois modos.
- Ao arrastar uma nota, as ligadas vêm junto como elástico; arrastar nunca apaga um link.
- Toque, zoom com pinça e fluidez no iPhone com 1.000 notas.

## Visual
Minimalista, cara de terminal. Cores só em variáveis CSS.
- Neon (padrão): fundo #000000, texto #E6E6E6, verde #39FF88, azul #5CE1FF, vermelho #FF3B5C
- Hermes: petróleo escuro com texto creme
- Claro

## Ordem
1) protótipo do gráfico (ATUAL)  2) notas e links  3) sincronização  4) anexos e busca  5) Tauri

## Etapa 1: divisão de arquivos
Contrato: `src/lib/graph/types.ts` (não alterar sem avisar o coordenador).

Codex:
- projeto (package.json, configs, index.html, src/main.ts, src/App.svelte, manifest PWA)
- `src/lib/graph/` (simulação, renderização em canvas, gestos, componente Graph.svelte)

Antigravity:
- `src/lib/brain/index.ts`: exporta `brainLayout: BrainLayout`
- `src/lib/sample/index.ts`: exporta `sampleGraph(count?: number): GraphData` (padrão 1000, determinístico)
- `src/styles/themes.css`: temas em `:root` / `[data-theme="neon"|"hermes"|"light"]`
- testes `*.test.ts` (Vitest) ao lado dos próprios módulos

Variáveis de tema: `--bg --fg --green --blue --red --muted --edge --font-mono`.

## Etapa 1b: fluidez e opções do gráfico (ATUAL)
Antigravity: `src/lib/graph/{Graph.svelte,render.ts,simulation.ts,simulation.test.ts}`.
Codex: `src/lib/graph/{filter.ts,settings.ts}`, `src/lib/components/`, `src/App.svelte`, `src/styles/app.css`, `src/lib/sample/`.

## Pedidos para a etapa 2 (referência: Obsidian no iPhone)
- Barra inferior: voltar, avançar, busca, nova nota, abas, menu
- Explorador de arquivos, busca, etiquetas, propriedades, marcadores
- Troca rápida, paleta de comandos, nota de hoje (formato de data, pasta, modelo), inserir modelo
- Configurações: aparência, interface, editor, arquivos e links, atalhos
- A decidir depois: canvas, bases, plugins

## Etapa 2: notas e links (ATUAL)
Contrato: `src/lib/notes/types.ts`.
Antigravity: `src/lib/notes/{store,links}.ts` e testes, `src/lib/graph/{Graph.svelte,render.ts}`, `src/styles/themes.css`.
Codex: `src/App.svelte`, `src/lib/components/`, `src/lib/editor/`, `src/styles/app.css`.
Atenção: o iPhone acessa por http na rede local (contexto não seguro): sem crypto.randomUUID, crypto.subtle ou clipboard.

## Etapa 3: sincronização (ATUAL)
Contrato: `src/lib/sync/types.ts`. Banco: `supabase/schema.sql` (já aplicado; o projeto Supabase é compartilhado com outro app, mexer só em `openotes_notes`).
Config: `.env.local` (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY).
Antigravity: `src/lib/sync/`, `src/lib/notes/` e testes.
Codex: `src/App.svelte`, `src/lib/components/`, `src/styles/app.css`.

## Etapa 4: anexos e busca (ATUAL)
Contratos: `src/lib/attachments/types.ts`, `src/lib/search/types.ts`. SQL: `supabase/anexos.sql`.
Antigravity: `src/lib/attachments/`, `src/lib/search/`, `src/lib/sync/`, `src/lib/notes/`.
Codex: `src/App.svelte`, `src/lib/components/`, `src/lib/editor/`, `src/styles/app.css`.

## Etapa 6: layout de PC no estilo Obsidian (ATUAL)
Só em telas largas (>= 900px e ponteiro fino); o layout do celular não muda.

## Refino visual (etapas R1 a R4)
Não mudar formato das notas, sincronização nem atalhos. Commits só locais; push só com aprovação do usuário.
Pontos do gráfico: cinza por padrão; cor só vem de filtros/grupos (azul na seleção).
Metas: 60 fps com 1.000 notas e 2.000 links; respeitar "reduzir movimento"; temas Neon, Hermes e Claro.

R1 a R3 (gráfico), um único agente (Claude): `src/lib/graph/`, `src/lib/brain/`, `src/lib/sample/`,
`src/lib/components/GraphPanel.svelte` e, em `src/App.svelte`, apenas o bloco do modo demonstração.

R4 (interface), Codex, branch `etapa4-interface`: resto de `src/App.svelte`, demais componentes,
`src/lib/editor/`, `src/styles/`, `src-tauri/`.
- Ícones Lucide com dica ao passar o mouse, no lugar de caracteres.
- Menos bordas; superfícies #000, #0A0A0A, #111 (em variáveis por tema); neon só no ativo.
- Fonte mono nos menus; Inter (embutida, funciona offline) no texto das notas.
- Barra de título própria no Windows (Tauri), nada muda no navegador.
- Gráfico ocupa o máximo; painel Detalhes fechado sem nota aberta.
- Painéis redimensionáveis, abrir/fechar em 150 a 220 ms.
- Ctrl+P centralizada com fundo desfocado.
- Prévia da nota ao passar o mouse em nó ou [[link]].
- Telas vazias com uma ação clara.
- iPhone: gráfico em tela cheia, nota em painel que sobe de baixo, toques >= 44 px, áreas seguras.

Contrato da prévia: `Graph.svelte` chama a prop opcional `onhover?(alvo: { id: string; x: number; y: number } | null)`,
com x/y em pixels da janela (clientX/clientY). O R1 implementa; o R4 só consome.

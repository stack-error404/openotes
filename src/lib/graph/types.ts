export interface NoteNode {
  id: string;
  title: string;
  folder: string;
}

export interface NoteLink {
  source: string;
  target: string;
}

export interface GraphData {
  nodes: NoteNode[];
  links: NoteLink[];
}

export type GraphMode = 'brain' | 'free';

export interface Point {
  x: number;
  y: number;
}

/**
 * Coordenadas de mundo: origem no centro do cérebro, y para baixo,
 * largura aproximada de 2000 unidades. O cérebro é visto de lado,
 * com a frente para a esquerda.
 */
export interface BrainLayout {
  /** Contorno fechado da silhueta. */
  outline: Point[];
  /** Sulcos internos (linhas abertas). */
  sulci: Point[][];
  /** Estrias do cerebelo. */
  striations: Point[][];
  /** Pontos decorativos dentro da forma, para quando há poucas notas. */
  particles: Point[];
  /**
   * Ponto-alvo de cada nota (chave = id), dentro da silhueta.
   * Notas da mesma pasta ficam na mesma região. Determinístico.
   */
  targets(nodes: NoteNode[]): Map<string, Point>;
}

export type NodeKind = 'note' | 'tag' | 'attachment' | 'missing';

/** Campos opcionais usados por filtros e grupos. `color` é resolvida por filterGraph. */
export interface NoteNode {
  tags?: string[];
  kind?: NodeKind;
  /** Cor CSS literal (#rrggbb) do grupo; sem ela, o renderizador usa o tema. */
  color?: string;
}

export interface GraphGroup {
  /** "tag:#nome" ou texto procurado no título. O primeiro grupo que casar vence. */
  query: string;
  color: string;
}

export interface GraphFilters {
  query: string;
  showTags: boolean;
  showAttachments: boolean;
  existingOnly: boolean;
  showOrphans: boolean;
}

export interface GraphDisplay {
  /** Multiplicadores, 1 = padrão. */
  nodeSize: number;
  linkWidth: number;
  /** Zoom mínimo (view.scale) para mostrar rótulos. */
  labelZoom: number;
  /** Forças do modo Livre; multiplicadores, 1 = padrão. */
  centerForce: number;
  repelForce: number;
  linkForce: number;
  linkDistance: number;
  /** Física e aparência; multiplicadores, 1 = padrão. */
  elasticity: number;
  curvature: number;
  damping: number;
  brightness: number;
}

/**
 * Props de Graph.svelte:
 *   graph: GraphData (já filtrado e colorido), mode: GraphMode,
 *   display: GraphDisplay, replay: number (ao incrementar, repete a animação de montagem)
 */

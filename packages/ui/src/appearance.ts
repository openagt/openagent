// How the dashboard looks, beyond light or dark: the colour of its buttons and links,
// and its three fonts, each a pick from a short list. The lists are shared by the daemon, which
// keeps only a known pick in the person's preferences, and by the page, which offers and applies
// them. No pick is the first of each list: the dashboard's own look.

/**
 * The colour of buttons, links and what is picked: one of Tailwind's, as shadcn's themes offer
 * them. None picked is the greys' own.
 */
export const ACCENTS = ['amber', 'blue', 'cyan', 'emerald', 'fuchsia', 'green', 'indigo', 'lime', 'orange', 'pink', 'purple', 'red', 'rose', 'sky', 'teal', 'violet', 'yellow'] as const
export type Accent = (typeof ACCENTS)[number]

/** The picked colour if it is one of the list, else none. */
export function accentOf(accent: unknown): Accent | undefined {
  return (ACCENTS as readonly unknown[]).includes(accent) ? (accent as Accent) : undefined
}

/** The font of the page and the chat, by its family's name. */
export const FONTS = {
  'ibm-plex-sans': 'IBM Plex Sans',
  figtree: 'Figtree',
  inter: 'Inter',
  geist: 'Geist',
  'plus-jakarta-sans': 'Plus Jakarta Sans',
  manrope: 'Manrope',
} as const
export type Font = keyof typeof FONTS

/** The font of code: code blocks, a read's lines, the Files pane's files. */
export const CODE_FONTS = {
  'jetbrains-mono': 'JetBrains Mono',
  'geist-mono': 'Geist Mono',
  'ibm-plex-mono': 'IBM Plex Mono',
  'fira-code': 'Fira Code',
  'source-code-pro': 'Source Code Pro',
} as const
export type CodeFont = keyof typeof CODE_FONTS

/** The font a Markdown file is read in, in the Files pane: a serif, as Claude Code on the web's, or the page's own (`app`). */
export const DOCUMENT_FONTS = {
  'source-serif-4': 'Source Serif 4',
  newsreader: 'Newsreader',
  literata: 'Literata',
  app: 'The page’s font',
} as const
export type DocumentFont = keyof typeof DOCUMENT_FONTS

/** The name a family's face is declared under in the stylesheets that ship it (dashboard/lib/fonts.ts): the variable font's, but for IBM Plex Mono, which has none. */
export function fontFace(family: string): string {
  return family === 'IBM Plex Mono' ? family : `${family} Variable`
}

export const isFont = (value: unknown): value is Font => typeof value === 'string' && Object.hasOwn(FONTS, value)
export const isCodeFont = (value: unknown): value is CodeFont => typeof value === 'string' && Object.hasOwn(CODE_FONTS, value)
export const isDocumentFont = (value: unknown): value is DocumentFont => typeof value === 'string' && Object.hasOwn(DOCUMENT_FONTS, value)

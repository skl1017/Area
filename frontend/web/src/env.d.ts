interface ImportMetaEnv {
  /** Gateway origin, e.g. http://localhost. Empty: same origin. */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

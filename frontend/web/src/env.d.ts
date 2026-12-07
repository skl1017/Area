interface ImportMetaEnv {
  /** Gateway origin, e.g. http://localhost:8080. Empty: same origin. */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

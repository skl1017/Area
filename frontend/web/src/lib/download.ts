// Saves a file through the browser's download.
export function downloadFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // Later: some browsers read the URL after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

// "Été : issues → Discord" → "ete-issues-discord.area.json"
export function templateFileName(workflowName: string): string {
  const slug = workflowName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
  return `${slug || 'workflow'}.area.json`
}

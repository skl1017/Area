// Copies text when the browser allows it (HTTPS or localhost).
export async function copyText(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch (error) {
    console.warn('Clipboard write failed', error)
    return false
  }
}

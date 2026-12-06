// Leaves the app for another site (OAuth2 provider). In its own module so
// tests can replace it: jsdom does not implement navigation.
export function redirectTo(url: string): void {
  window.location.assign(url)
}

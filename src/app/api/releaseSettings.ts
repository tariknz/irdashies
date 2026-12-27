// Packaging and the installed client must agree on what enables the API.
export function validPublishableKey(publishableKey: string) {
  return /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey);
}

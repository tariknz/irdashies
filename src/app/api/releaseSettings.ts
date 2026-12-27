// Packaging and the installed client must agree on what enables the API.
export function validReleaseApiSettings(
  project: string,
  publishableKey: string
) {
  return (
    /^[a-z]{20}$/.test(project) &&
    /^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)
  );
}

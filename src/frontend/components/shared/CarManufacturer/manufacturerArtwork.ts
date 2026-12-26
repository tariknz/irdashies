const artwork = import.meta.glob<string>(
  '../../../assets/img/manufacturers/*.svg',
  {
    eager: true,
    query: '?url&no-inline',
    import: 'default',
  }
);
export const images = new Map(
  Object.entries(artwork).map(([path, url]) => [
    path.slice(path.lastIndexOf('/') + 1),
    url,
  ])
);

export function badgeName(key: string, isLmu: boolean) {
  return isLmu && (key === 'ferrari' || key === 'mclaren') ? 'lmu-' + key : key;
}

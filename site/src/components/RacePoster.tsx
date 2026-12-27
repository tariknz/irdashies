export function RacePoster() {
  return (
    <picture className="pointer-events-none absolute inset-x-0 top-0 aspect-video">
      <source media="(max-width: 767px)" srcSet="/road-atlanta-mobile.jpg" />
      <img className="size-full object-cover" src="/road-atlanta.jpg" alt="" />
    </picture>
  );
}
